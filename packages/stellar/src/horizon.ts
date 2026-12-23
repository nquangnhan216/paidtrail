import { isTrusted, parseAmount, type Asset, type History, type Listed, type Network, type Origin, type Transfer } from "@paidtrail/core";
import { NETWORKS } from "./config.ts";

type Fetcher = typeof fetch;
type Wait = (ms: number) => Promise<void>;
/** Horizon's JSON. Only the fields used here, all of them optional until checked. */
type Raw = Record<string, any>;

const PAGE = 200;
const MAX_RECORDS = 5_000;
const BUSY = 50;
const RETRY_AFTER = [1_000, 3_000];

const toSeconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const toAsset = (r: Raw): Asset => (r.asset_type === "native" ? { code: "XLM", issuer: null } : { code: r.asset_code, issuer: r.asset_issuer });
const XLM: Asset = { code: "XLM", issuer: null };

/** Turns one Horizon record into the money movements it contains. */
export function toTransfers(record: unknown): Transfer[] {
  const r = record as Raw;
  if (r.transaction_successful === false) return [];
  const base = { id: String(r.id), opId: String(r.id), txHash: r.transaction_hash, at: toSeconds(r.created_at) };
  switch (r.type) {
    case "payment":
    case "path_payment_strict_send":
    case "path_payment_strict_receive":
      return [{ ...base, from: r.from, to: r.to, asset: toAsset(r), amount: parseAmount(r.amount), kind: "payment" }];
    case "create_account":
      return [{ ...base, from: r.funder, to: r.account, asset: XLM, amount: parseAmount(r.starting_balance), kind: "create" }];
    case "account_merge":
      return [{ ...base, from: r.account, to: r.into, asset: XLM, amount: null, kind: "merge" }];
    case "invoke_host_function":
      return ((r.asset_balance_changes ?? []) as Raw[]).flatMap((change, index): Transfer[] =>
        change.type === "transfer"
          ? [{ ...base, id: `${r.id}:${index}`, from: change.from, to: change.to, asset: toAsset(change), amount: parseAmount(change.amount), kind: "contract" }]
          : []);
    case "create_claimable_balance": {
      const [code, issuer] = String(r.asset).split(":");
      const asset = issuer ? { code: code!, issuer } : XLM;
      return (r.claimants as Raw[]).map((claimant, index) =>
        ({ ...base, id: `${r.id}:${index}`, from: r.source_account, to: claimant.destination, asset, amount: parseAmount(r.amount), kind: "claimable" }));
    }
    default:
      return [];
  }
}

class NotFound extends Error {}

export class HorizonReader {
  readonly #network: Network;
  readonly #base: string;
  readonly #fetch: Fetcher;
  readonly #wait: Wait;
  #oldest: Promise<number> | undefined;

  constructor(network: Network, fetcher: Fetcher = (...args) => fetch(...args), wait: Wait = (ms) => new Promise((done) => setTimeout(done, ms))) {
    this.#network = network;
    this.#base = NETWORKS[network].horizon;
    this.#fetch = fetcher;
    this.#wait = wait;
  }

  async #get(path: string): Promise<Raw> {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.#fetch(this.#base + path, { signal: AbortSignal.timeout(20_000) });
        if (response.ok) return (await response.json()) as Raw;
        if (response.status === 404 || response.status === 400) throw new NotFound(path);
        throw new Error(`Horizon answered ${response.status}`);
      } catch (error) {
        const delay = RETRY_AFTER[attempt];
        if (error instanceof NotFound || delay === undefined) throw error;
        await this.#wait(delay);
      }
    }
  }

  async #records(path: string): Promise<Raw[]> {
    const records = (await this.#get(path))._embedded?.records;
    if (!Array.isArray(records)) throw new Error("Unexpected answer from Horizon");
    return records;
  }

  /** The time of the oldest ledger this server still has. */
  #oldestTime(): Promise<number> {
    this.#oldest ??= (async () => {
      const elder = (await this.#get("/")).history_elder_ledger;
      return toSeconds((await this.#get(`/ledgers/${elder}`)).closed_at);
    })();
    return this.#oldest;
  }

  /**
   * Everything that moved in or out of an account since a time, newest first.
   * Reads operations, because Horizon's payments list leaves out claimable balances.
   */
  async history(account: string, since: number): Promise<History> {
    const transfers: Transfer[] = [];
    const result = (complete: boolean, coveredFrom: number): History => ({ account, transfers, complete, coveredFrom });
    let read = 0;
    let cursor = "";
    let created = false;
    let earliest = Math.floor(Date.now() / 1000);
    try {
      while (read < MAX_RECORDS) {
        const records = await this.#records(`/accounts/${account}/operations?limit=${PAGE}&order=desc${cursor && `&cursor=${cursor}`}`);
        for (const record of records) {
          const at = toSeconds(record.created_at);
          if (at < since) return result(true, since);
          transfers.push(...toTransfers(record).filter((t) => t.from === account || t.to === account));
          earliest = at;
          created ||= record.type === "create_account" && record.account === account;
        }
        read += records.length;
        if (records.length < PAGE) {
          if (created) return result(true, since);
          const oldest = await this.#oldestTime();
          return oldest <= since ? result(true, since) : result(false, oldest);
        }
        cursor = String(records.at(-1)!.id);
      }
    } catch {
      // Whatever was read is still useful, but it must be marked incomplete.
    }
    return result(false, earliest);
  }

  /** Looks up one payment by the ID used in statements. */
  async payment(id: string): Promise<Listed> {
    try {
      const record = await this.#get(`/operations/${id.split(":")[0]}`);
      if (record.transaction_successful === false) return "failed";
      return toTransfers(record).find((t) => t.id === id && t.kind !== "claimable") ?? "missing";
    } catch (error) {
      return error instanceof NotFound ? "missing" : "unknown";
    }
  }

  /** Who created an account, if that's still in the server's history. */
  async origin(account: string): Promise<Origin> {
    if (account.startsWith("C")) return { kind: "unknown" };
    try {
      // A sponsored account's first operation is the sponsorship, but its first payment is still its creation.
      const [first] = await this.#records(`/accounts/${account}/payments?limit=1&order=asc`);
      if (!first) return { kind: "unknown" };
      return first.type === "create_account" && first.account === account ? { kind: "created-by", funder: first.funder } : { kind: "older" };
    } catch {
      return { kind: "unknown" };
    }
  }

  /** True for accounts that deal with many others, such as exchanges. Tiny amounts and made-up tokens don't count. */
  async isBusy(account: string): Promise<boolean | "unknown"> {
    if (account.startsWith("C")) return "unknown";
    try {
      const transfers = (await this.#records(`/accounts/${account}/payments?limit=${PAGE}&order=desc`)).flatMap(toTransfers);
      const worthwhile = (t: Transfer) => t.amount !== null && (t.asset.issuer === null ? t.amount >= parseAmount("5") : isTrusted(this.#network, t.asset) && t.amount >= parseAmount("1"));
      const others = new Set(transfers.filter((t) => (t.from === account || t.to === account) && worthwhile(t)).map((t) => (t.from === account ? t.to : t.from)));
      others.delete(account);
      return others.size >= BUSY;
    } catch {
      return "unknown";
    }
  }
}
