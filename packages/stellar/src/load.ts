import {
  MAX_PAYERS, analyse, choosePayments, countedPayments, fingerprint, middleAccounts, windowStart,
  type Analysis, type AnalysisInput, type Listed, type Network, type Statement,
} from "@paidtrail/core";
import { NETWORKS } from "./config.ts";
import { PaidtrailContract } from "./contract.ts";
import { HorizonReader } from "./horizon.ts";

export type Deps = {
  reader: Pick<HorizonReader, "history" | "payment" | "origin" | "isBusy">;
  /** Null where the contract isn't deployed. */
  contract: Pick<PaidtrailContract, "confirmation" | "record"> | null;
  now: () => number;
};

export const defaultDeps = (network: Network): Deps => ({
  reader: new HorizonReader(network),
  contract: network === "testnet" && NETWORKS.testnet.contract ? new PaidtrailContract("testnet") : null,
  now: () => Math.floor(Date.now() / 1000),
});

/** Keeps each history, so choosing payments and checking them reads it only once. */
export function rememberHistory(reader: Deps["reader"]): Deps["reader"] {
  const kept = new Map<string, ReturnType<HorizonReader["history"]>>();
  return {
    history: (account, since) => {
      const key = `${account}:${since}`;
      if (!kept.has(key)) kept.set(key, reader.history(account, since));
      return kept.get(key)!;
    },
    payment: (id) => reader.payment(id),
    origin: (account) => reader.origin(account),
    isBusy: (account) => reader.isBusy(account),
  };
}

/** Runs at most `size` jobs at once, to stay within the public servers' limits. */
function limiter(size: number) {
  const queue: (() => void)[] = [];
  let running = 0;
  return async <T>(job: () => Promise<T>): Promise<T> => {
    if (running >= size) await new Promise<void>((start) => queue.push(start));
    else running++;
    try {
      return await job();
    } finally {
      const next = queue.shift();
      if (next) next();
      else running--;
    }
  };
}

const isContract = (address: string) => address.startsWith("C");

/** Reads everything a statement depends on from the ledger, then runs the checks. */
export async function loadAnalysis(statement: Statement, mode: AnalysisInput["mode"], deps: Deps = defaultDeps(statement.network)): Promise<Analysis> {
  const { reader, contract } = deps;
  const limit = limiter(4);
  const collect = async <T>(keys: string[], read: (key: string) => Promise<T>): Promise<Record<string, T>> =>
    Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await limit(() => read(key))] as const)));
  const since = windowStart(statement);

  const [history, record] = await Promise.all([
    limit(() => reader.history(statement.account, since)),
    mode === "preview" ? null
      : contract ? fingerprint(statement).then((hash) => limit(() => contract.record(statement.account, hash)))
      : ("unknown" as const),
  ]);

  const known = new Map(history.transfers.filter((t) => t.kind !== "claimable").map((t) => [t.id, t]));
  const lookedUp = await collect<Listed>(statement.payments.filter((id) => !known.has(id)), (id) => reader.payment(id));
  const listed = Object.fromEntries(statement.payments.map((id) => [id, known.get(id) ?? lookedUp[id]!]));

  const payers = [...new Set(countedPayments(statement, listed).map((t) => t.from))].slice(0, MAX_PAYERS);
  const accounts = payers.filter((payer) => !isContract(payer));
  const [payerHistories, origins, confirmations] = await Promise.all([
    collect(accounts, (payer) => reader.history(payer, since)),
    collect(accounts, (payer) => reader.origin(payer)),
    contract ? collect(payers, (payer) => contract.confirmation(payer, statement.account)) : Object.fromEntries(payers.map((payer) => [payer, null])),
  ]);
  const unconfirmed = accounts.filter((payer) => !(confirmations as Record<string, unknown>)[payer]);
  const busy = await collect([...new Set([...middleAccounts(history, payerHistories, statement.account), ...unconfirmed])], (account) => reader.isBusy(account));

  return analyse({ statement, mode, history, listed, payerHistories, origins, busy, confirmations, record, now: deps.now() });
}

/** With the 90-day look-back, this just fits the year that Stellar's public server keeps. */
const CHECK_PERIOD = 274 * 86_400;

export type AccountCheck = { analysis: Analysis; from: number; to: number; total: number };

/** Checks any account's recent USDC and EURC income. Nothing is published. */
export async function checkAccount(network: Network, account: string): Promise<AccountCheck | "empty" | "unreadable"> {
  const deps = defaultDeps(network);
  const reader = rememberHistory(deps.reader);
  const to = deps.now();
  const from = to - CHECK_PERIOD;
  const draft: Statement = { v: 1, network, contract: NETWORKS[network].contract ?? "", account, from, to, payments: [], issued: to };
  const history = await reader.history(account, windowStart(draft));
  const { ids, total } = choosePayments(history, network, from, to);
  if (!ids.length) return history.complete ? "empty" : "unreadable";
  return { analysis: await loadAnalysis({ ...draft, payments: ids }, "preview", { ...deps, reader }), from, to, total };
}
