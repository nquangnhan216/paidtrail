import { expect, test } from "vitest";
import { fingerprint, parseAmount, type Asset, type Confirmation, type History, type Listed, type Origin, type Statement, type StatementRecord, type Transfer } from "@paidtrail/core";
import { loadAnalysis, rememberHistory } from "../src/load.ts";

const g = (letter: string) => "G" + letter.repeat(55);
const [ME, CLIENT, MIDDLE, STRANGER] = [g("A"), g("B"), g("D"), g("E")] as [string, string, string, string];
const PAYER_CONTRACT = "C" + "B".repeat(55);
const USDC: Asset = { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" };
const FROM = 1_790_000_000, TO = FROM + 1_000_000, NOW = TO + 1000;
let id = 1;
const pay = (from: string, to: string, amount: string, at = FROM + 5000): Transfer => {
  const n = String(id++);
  return { id: n, opId: n, txHash: n, at, from, to, asset: USDC, amount: parseAmount(amount), kind: "payment" };
};

function world(all: Transfer[], options: { hidden?: Transfer[]; confirmed?: boolean } = {}) {
  const log = { history: [] as string[], origin: [] as string[], busy: [] as string[], payment: [] as string[], confirmation: [] as string[], record: [] as string[] };
  let running = 0, most = 0;
  const slow = async <T>(value: T) => {
    most = Math.max(most, ++running);
    await new Promise((done) => setTimeout(done, 1));
    running--;
    return value;
  };
  const reader = {
    history: (account: string, since: number): Promise<History> => {
      log.history.push(account);
      return slow({ account, complete: true, coveredFrom: since, transfers: all.filter((t) => t.from === account || t.to === account) });
    },
    payment: (key: string): Promise<Listed> => { log.payment.push(key); return slow(options.hidden?.find((t) => t.id === key) ?? "missing"); },
    origin: (account: string): Promise<Origin> => { log.origin.push(account); return slow({ kind: "created-by", funder: STRANGER }); },
    isBusy: (account: string) => { log.busy.push(account); return slow(false); },
  };
  const contract = {
    confirmation: (payer: string, _payee: string): Promise<Confirmation | null> => {
      log.confirmation.push(payer);
      return slow(options.confirmed === false ? null : { since: FROM, until: TO, confirmedAt: TO });
    },
    record: (_owner: string, hash: string): Promise<StatementRecord | null> => { log.record.push(hash); return slow({ publishedAt: TO, expiresAt: NOW + 10, cancelled: false }); },
  };
  return { deps: { reader, contract, now: () => NOW }, log, most: () => most };
}

const statement = (listed: Transfer[], change: Partial<Statement> = {}): Statement => ({
  v: 1, network: "testnet", contract: "C" + "A".repeat(55), account: ME, from: FROM, to: TO, payments: listed.map((t) => t.id), issued: TO, ...change,
});

test("an honest statement is clear, and its fingerprint is what gets looked up", async () => {
  const listed = [pay(CLIENT, ME, "100"), pay(STRANGER, ME, "50")];
  const { deps, log } = world(listed);
  const s = statement(listed);
  const a = await loadAnalysis(s, "statement", deps);
  expect([a.result, a.confirmedPayers, a.checkedAt]).toEqual(["clear", 2, NOW]);
  expect(log.record).toEqual([await fingerprint(s)]);
  expect(log.history.sort()).toEqual([ME, CLIENT, STRANGER].sort());
  expect([log.busy, log.payment]).toEqual([[], []]);
});

test("a loop is found, and only the middle account is checked for being busy", async () => {
  const listed = [pay(CLIENT, ME, "100")];
  const { deps, log } = world([...listed, pay(ME, MIDDLE, "100", FROM), pay(MIDDLE, CLIENT, "100", FROM + 1), pay(ME, STRANGER, "3")]);
  expect((await loadAnalysis(statement(listed), "statement", deps)).result).toBe("warning");
  expect(log.busy).toEqual([MIDDLE]);
});

test("a contract that paid is never asked for a history", async () => {
  const listed = [pay(PAYER_CONTRACT, ME, "100")];
  const { deps, log } = world(listed);
  const a = await loadAnalysis(statement(listed), "statement", deps);
  expect(a.result).toBe("incomplete");
  expect(log.history).toEqual([ME]);
  expect(a.payers[0]!.address).toBe(PAYER_CONTRACT);
});

test("a listed payment that isn't in the history is looked up by its ID", async () => {
  const [known, hidden, wrong] = [pay(CLIENT, ME, "100"), pay(CLIENT, ME, "25"), pay(CLIENT, STRANGER, "9")];
  const { deps, log } = world([known!], { hidden: [hidden!, wrong!] });
  const a = await loadAnalysis(statement([known!, hidden!]), "statement", deps);
  expect(log.payment).toEqual([hidden!.id]);
  expect(a.payers[0]!.totals.USDC).toBe(parseAmount("125"));
  expect((await loadAnalysis(statement([known!, wrong!]), "statement", deps)).result).toBe("problem");
  expect((await loadAnalysis(statement([known!], { payments: ["999999"] }), "statement", deps)).result).toBe("problem");
});

test("a preview doesn't look for a published statement", async () => {
  const listed = [pay(CLIENT, ME, "100")];
  const { deps, log } = world(listed);
  expect((await loadAnalysis(statement(listed), "preview", deps)).result).toBe("clear");
  expect(log.record).toEqual([]);
});

test("without a contract, as on mainnet, nobody counts as confirmed", async () => {
  const listed = [pay(CLIENT, ME, "100")];
  const { deps } = world(listed);
  const a = await loadAnalysis(statement(listed), "preview", { ...deps, contract: null });
  expect([a.confirmedPayers, a.payers.length, a.result]).toEqual([0, 1, "clear"]);
  // A published statement can't be checked there, so it can't pass.
  expect((await loadAnalysis(statement(listed), "statement", { ...deps, contract: null })).result).toBe("incomplete");
});

test("runs at most 4 requests at once, and follows at most 20 payers", async () => {
  const letters = [..."BCDEFGHIJKLMNOPQRSTUV"];
  const listed = letters.map((l) => pay(g(l), ME, "1"));
  expect(listed).toHaveLength(21);
  const { deps, log, most } = world(listed);
  expect((await loadAnalysis(statement(listed), "statement", deps)).result).toBe("incomplete");
  expect(most()).toBe(4);
  expect(log.history).toHaveLength(21);
  const twenty = world(listed.slice(0, 20));
  expect((await loadAnalysis(statement(listed.slice(0, 20)), "statement", twenty.deps)).result).toBe("clear");
});

test("rememberHistory asks for each account's history only once", async () => {
  const { deps, log } = world([pay(CLIENT, ME, "1")]);
  const reader = rememberHistory(deps.reader);
  const [a, b] = await Promise.all([reader.history(ME, 5), reader.history(ME, 5)]);
  expect(a).toBe(b);
  await reader.history(ME, 6);
  await reader.history(CLIENT, 5);
  expect(log.history).toEqual([ME, ME, CLIENT]);
  expect(await reader.isBusy(ME)).toBe(false);
});

test("unconfirmed payers are checked for being busy, contracts aren't", async () => {
  const listed = [pay(CLIENT, ME, "1"), pay(PAYER_CONTRACT, ME, "1")];
  const { deps, log } = world(listed, { confirmed: false });
  await loadAnalysis(statement(listed), "statement", deps);
  expect(log.busy).toEqual([CLIENT]);
});
