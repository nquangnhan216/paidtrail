import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseAmount } from "@paidtrail/core";
import { HorizonReader, toTransfers } from "../src/horizon.ts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const seconds = (iso: string) => Date.parse(iso) / 1000;
const ME = "G" + "A".repeat(55);
const other = (n: number) => "G" + n.toString(26).replace(/./g, (c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[parseInt(c, 26)]!).padStart(55, "2");

type Reply = { status?: number; body?: unknown } | "offline";

/** A pretend Horizon. Each path has a queue of replies; the last one repeats. */
function server(routes: Record<string, Reply | Reply[]>) {
  const calls: string[] = [];
  const waits: number[] = [];
  const queues = Object.fromEntries(Object.entries(routes).map(([path, r]) => [path, Array.isArray(r) ? [...r] : [r]]));
  const fetcher = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const path = url.pathname + url.search;
    calls.push(path);
    const key = Object.keys(queues).sort((a, b) => b.length - a.length).find((k) => (k.startsWith("=") ? path === k.slice(1) : path.startsWith(k)));
    if (!key) throw new Error(`Unexpected request: ${path}`);
    const queue = queues[key]!;
    const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (reply === "offline") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
  }) as typeof fetch;
  return { reader: new HorizonReader("testnet", fetcher, async (ms) => { waits.push(ms); }), calls, waits };
}

const page = (records: unknown[]): Reply => ({ body: { _embedded: { records } } });
const START = Date.UTC(2026, 10, 1) / 1000;
/** Payment number n, one second later than payment n-1. */
const payment = (n: number, from = other(1), to = ME) => ({
  id: String(n), type: "payment", created_at: new Date((START + n) * 1000).toISOString(), transaction_hash: "tx" + n, transaction_successful: true,
  from, to, amount: "1.0000000", asset_type: "native",
});
const created = (n: number, account = ME, funder = other(9)) => ({
  id: String(n), type: "create_account", created_at: new Date((START + n) * 1000).toISOString(), transaction_hash: "tx" + n, transaction_successful: true,
  account, funder, starting_balance: "10.0000000",
});
const PAYMENTS = `/accounts/${ME}/operations`;
/** The server's history starts at START. */
const OLDEST = { "=/": { body: { history_elder_ledger: 7 } }, "/ledgers/7": { body: { closed_at: new Date(START * 1000).toISOString() } } };

describe("toTransfers with real records", () => {
  test.each(["payment", "path_payment_strict_send", "path_payment_strict_receive"])("%s means what the receiver got", (name) => {
    const r = fixture(name);
    expect(toTransfers(r)).toEqual([{
      id: r.id, opId: r.id, txHash: r.transaction_hash, at: seconds(r.created_at), from: r.from, to: r.to,
      asset: { code: r.asset_code, issuer: r.asset_issuer }, amount: parseAmount(r.amount), kind: "payment",
    }]);
    expect(r.source_amount).not.toBe(r.amount);
  });

  test("XLM has no issuer", () => {
    expect(toTransfers(fixture("payment_native"))[0]!.asset).toEqual({ code: "XLM", issuer: null });
  });

  test("creating an account pays its starting balance", () => {
    const r = fixture("create_account");
    expect(toTransfers(r)).toMatchObject([{ from: r.funder, to: r.account, amount: parseAmount(r.starting_balance), asset: { code: "XLM", issuer: null }, kind: "create" }]);
  });

  test("closing an account moves an unstated amount", () => {
    const r = fixture("account_merge");
    expect(toTransfers(r)).toMatchObject([{ from: r.account, to: r.into, amount: null, kind: "merge" }]);
  });

  test("a contract call gives one transfer per balance change, skipping mints and burns but keeping their positions", () => {
    const r = fixture("contract_mixed");
    expect(toTransfers(r)).toMatchObject([{ id: `${r.id}:4`, opId: r.id, amount: 162181150n, to: "GAMNA2Q6NTZSUBLMEXLTIXYORE7OXJJBMEGIX7T2OXDAKIA7CCKN4RJV", kind: "contract" }]);
    expect(toTransfers(fixture("contract_transfer")).map((t) => t.id)).toEqual(["284115501130944513:0", "284115501130944513:1", "284115501130944513:2"]);
  });

  test("anything else moves no money", () => {
    expect(toTransfers({ ...fixture("payment"), type: "change_trust" })).toEqual([]);
    expect(toTransfers({ ...fixture("payment"), transaction_successful: false })).toEqual([]);
  });
});

describe("history", () => {
  test("stops at the first record older than asked for", async () => {
    const { reader, calls } = server({ [PAYMENTS]: page([payment(30), payment(20), payment(10)]) });
    const h = await reader.history(ME, START + 20);
    expect(h).toMatchObject({ account: ME, complete: true, coveredFrom: START + 20 });
    expect(h.transfers.map((t) => t.id)).toEqual(["30", "20"]);
    expect(calls).toHaveLength(1);
  });

  test("follows pages", async () => {
    const first = Array.from({ length: 200 }, (_, i) => payment(1000 - i));
    const { reader, calls } = server({ [PAYMENTS]: [page(first), page([payment(5)])] });
    const h = await reader.history(ME, START + 6);
    expect([h.transfers.length, h.complete]).toEqual([200, true]);
    expect(calls[1]).toContain("cursor=801");
  });

  test("leaves out transfers in the same contract call that don't touch the account", async () => {
    const r = fixture("contract_transfer");
    const account = "CDEXKHTLZ24O7OIKNCUMA6I4KFINHOQQAHZ3RNYUH3THVKAFDLOGAXIS";
    const { reader } = server({ [`/accounts/${account}/operations`]: page([r, { ...payment(1), created_at: "2020-01-01T00:00:00Z" }]) });
    expect((await reader.history(account, seconds(r.created_at) - 1)).transfers.map((t) => t.id)).toEqual([`${r.id}:0`, `${r.id}:2`]);
  });

  test("is incomplete after 5,000 records", async () => {
    let next = 100_000;
    const pages = Array.from({ length: 30 }, () => page(Array.from({ length: 200 }, () => payment(next--))));
    const { reader, calls } = server({ [PAYMENTS]: pages });
    const h = await reader.history(ME, START);
    expect([h.transfers.length, h.complete, calls.length]).toEqual([5000, false, 25]);
    expect(h.coveredFrom).toBe(START + 95_001);
  });

  test("is complete if it reaches the account's creation, even if older history is gone", async () => {
    const { reader } = server({ ...OLDEST, [PAYMENTS]: page([payment(9), created(8)]) });
    expect(await reader.history(ME, START - 1000)).toMatchObject({ complete: true, coveredFrom: START - 1000 });
  });

  test("is incomplete if the server's history starts later than asked for", async () => {
    const { reader } = server({ ...OLDEST, [PAYMENTS]: page([payment(9)]) });
    expect(await reader.history(ME, START - 1000)).toMatchObject({ complete: false, coveredFrom: START });
  });

  test("is complete if the server's history goes back far enough", async () => {
    const { reader } = server({ ...OLDEST, [PAYMENTS]: page([payment(9)]) });
    expect(await reader.history(ME, START)).toMatchObject({ complete: true });
  });

  test("is incomplete if the server won't say how far back it goes", async () => {
    const { reader } = server({ "=/": "offline", [PAYMENTS]: page([payment(9)]) });
    expect(await reader.history(ME, START)).toMatchObject({ complete: false });
  });

  test("tries again when the server is busy", async () => {
    const { reader, waits } = server({ [PAYMENTS]: [{ status: 429 }, { status: 503 }, page([payment(30), payment(1)])] });
    expect(await reader.history(ME, START + 5)).toMatchObject({ complete: true });
    expect(waits).toEqual([1000, 3000]);
  });

  test("keeps what it has, marked incomplete, when a later page fails", async () => {
    const first = Array.from({ length: 200 }, (_, i) => payment(1000 - i));
    const { reader } = server({ [PAYMENTS]: [page(first), "offline"] });
    const h = await reader.history(ME, START);
    expect([h.transfers.length, h.complete, h.coveredFrom]).toEqual([200, false, START + 801]);
  });

  test("is empty and incomplete when nothing can be read", async () => {
    for (const reply of ["offline", { status: 404 }, { body: { odd: true } }] as Reply[])
      expect(await server({ [PAYMENTS]: reply }).reader.history(ME, START)).toMatchObject({ transfers: [], complete: false });
  });
});

describe("single lookups", () => {
  test("payment", async () => {
    const lookup = (reply: Reply, id = "5") => server({ "/operations/": reply }).reader.payment(id);
    expect(await lookup({ body: payment(5) })).toMatchObject({ id: "5", amount: 10_000_000n });
    expect(await lookup({ status: 404 })).toBe("missing");
    expect(await lookup({ body: { ...payment(5), transaction_successful: false } })).toBe("failed");
    expect(await lookup("offline")).toBe("unknown");
    expect(await lookup({ status: 500 })).toBe("unknown");
    expect(await lookup({ body: { ...payment(5), type: "manage_data" } })).toBe("missing");
    const r = fixture("contract_mixed");
    expect(await lookup({ body: r }, `${r.id}:4`)).toMatchObject({ id: `${r.id}:4` });
    expect(await lookup({ body: r }, `${r.id}:3`)).toBe("missing");
    expect(await lookup({ body: r }, r.id)).toBe("missing");
  });

  test("origin", async () => {
    const lookup = (reply: Reply, account = ME) => server({ [`/accounts/${account}/payments`]: reply }).reader.origin(account);
    expect(await lookup(page([created(1)]))).toEqual({ kind: "created-by", funder: other(9) });
    expect(await lookup(page([payment(1)]))).toEqual({ kind: "older" });
    expect(await lookup(page([created(1, other(3))]))).toEqual({ kind: "older" });
    expect(await lookup(page([]))).toEqual({ kind: "unknown" });
    expect(await lookup("offline")).toEqual({ kind: "unknown" });
  });

  test("isBusy from 50 different counterparties", async () => {
    const RECENT = `/accounts/${ME}/payments`;
    const lookup = (count: number, change = {}) => server({ [RECENT]: page(Array.from({ length: 200 }, (_, i) => ({ ...payment(i, other(i % count)), amount: "5.0000000", ...change }))) }).reader.isBusy(ME);
    expect(await lookup(50)).toBe(true);
    expect(await lookup(49)).toBe(false);
    expect(await server({ [RECENT]: "offline" }).reader.isBusy(ME)).toBe("unknown");
    // Dust and made-up tokens are free, so they don't make an account look busy.
    expect(await lookup(60, { amount: "4.9999999" })).toBe(false);
    const usdc = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" };
    expect(await lookup(60, { ...usdc, amount: "1.0000000" })).toBe(true);
    expect(await lookup(60, { ...usdc, amount: "0.9999999" })).toBe(false);
    expect(await lookup(60, { ...usdc, asset_issuer: other(3), amount: "9000.0000000" })).toBe(false);
  });

  test("contracts are never looked up", async () => {
    const { reader, calls } = server({});
    const contract = "C" + "A".repeat(55);
    expect(await reader.isBusy(contract)).toBe("unknown");
    expect(await reader.origin(contract)).toEqual({ kind: "unknown" });
    expect(calls).toEqual([]);
  });
});

describe("after review", () => {
  test("money set aside as a claimable balance goes to everyone who can claim it", () => {
    const r = fixture("claimable_balance");
    const [code, issuer] = r.asset.split(":");
    expect(toTransfers(r)).toMatchObject([{ from: r.source_account, to: r.claimants[0].destination, asset: { code, issuer }, amount: parseAmount(r.amount), kind: "claimable" }]);
    const two = toTransfers({ ...r, asset: "native", claimants: [{ destination: other(1) }, { destination: other(2) }] });
    expect(two.map((t) => [t.to, t.asset.code])).toEqual([[other(1), "XLM"], [other(2), "XLM"]]);
    expect(new Set(two.map((t) => t.id)).size).toBe(2);
  });

  test("a claimable balance can't be looked up as a payment", async () => {
    const r = fixture("claimable_balance");
    expect(await server({ "/operations/": { body: r } }).reader.payment(r.id)).toBe("missing");
  });

  test("a sponsored account's creator is found", async () => {
    const [sponsoring, creation] = fixture("sponsored_creation");
    expect([sponsoring.type, creation.type]).toEqual(["begin_sponsoring_future_reserves", "create_account"]);
    // Horizon's payments list starts with the creation. Its operations list starts with the sponsorship.
    const { reader } = server({ [`/accounts/${creation.account}/payments`]: page([creation]), [`/accounts/${creation.account}/operations`]: page([sponsoring, creation]) });
    expect(await reader.origin(creation.account)).toEqual({ kind: "created-by", funder: creation.funder });
  });

  test("a sponsored account's history is complete once its creation is reached", async () => {
    const begin = { ...payment(7), type: "begin_sponsoring_future_reserves" };
    const { reader } = server({ ...OLDEST, [PAYMENTS]: page([payment(9), created(8), begin]) });
    expect(await reader.history(ME, START - 1000)).toMatchObject({ complete: true });
  });
});
