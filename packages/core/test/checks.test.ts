import { describe, expect, test } from "vitest";
import { CANNOT_SEE, RESULT_TEXT, analyse, middleAccounts, parseAmount, windowStart, type Analysis, type CheckId, type Listed, type Transfer } from "../src/index.ts";
import { CLIENT, CLIENT2, DAY, EURC, FAKE, FROM, ME, MIDDLE, NOW, POOL, STRANGER, TO, USDC, XLM, build, honest, pay, type Scenario } from "./build.ts";

const seen: Analysis[] = [];
const run = (scenario: Scenario) => { const a = analyse(build(scenario)); seen.push(a); return a; };
const levels = (a: Analysis, check: CheckId) => a.findings.filter((f) => f.check === check).map((f) => f.level);
/** One client who paid 1000 USDC, plus whatever else happened. */
const paid1000 = (...others: Transfer[]) => run({ listed: [pay(CLIENT, ME, "1000")], others });

describe("an honest statement", () => {
  test("is clear, and says something about every check", () => {
    const a = run({ listed: honest() });
    expect(a.result).toBe("clear");
    expect(a.confirmedPayers).toBe(2);
    expect(a.payers.map((p) => [p.address, p.totals.USDC, p.count, p.confirmed])).toEqual([
      [CLIENT, parseAmount("1000"), 1, true], [CLIENT2, parseAmount("250"), 1, true],
    ]);
    const checks: CheckId[] = ["statement", "payments", "token", "direct-loop", "one-step-loop", "origin", "confirmation", "left-out"];
    for (const check of checks) expect(levels(a, check)).toEqual(["ok"]);
    expect(a.checkedAt).toBe(NOW);
  });
});

describe("statement record", () => {
  const withRecord = (record: ReturnType<typeof build>["record"]) => run({ listed: honest(), change: (i) => { i.record = record; } });
  const good = { publishedAt: 1, expiresAt: NOW + 1, cancelled: false };
  test("unpublished, cancelled or expired is a problem", () => {
    expect(withRecord(null).result).toBe("problem");
    expect(withRecord({ ...good, cancelled: true }).result).toBe("problem");
    expect(withRecord({ ...good, expiresAt: NOW }).result).toBe("problem");
    expect(withRecord(good).result).toBe("clear");
  });
  test("unreadable is never a pass", () => expect(withRecord("unknown").result).toBe("incomplete"));
  test("is skipped in a preview", () => {
    const a = run({ listed: honest(), change: (i) => { i.record = null; i.mode = "preview"; } });
    expect(a.result).toBe("clear");
    expect(levels(a, "statement")).toEqual([]);
  });
});

describe("listed payments", () => {
  const replaced = (value: Listed | undefined) => run({
    listed: honest(), change: (i) => { const id = i.statement.payments[0]!; if (value === undefined) delete i.listed[id]; else i.listed[id] = value; },
  });
  test("missing or failed is a problem", () => {
    expect(levels(replaced("missing"), "payments")).toEqual(["problem"]);
    expect(levels(replaced("failed"), "payments")).toEqual(["problem"]);
    expect(replaced("missing").result).toBe("problem");
  });
  test("unreadable is not a pass", () => {
    expect(replaced("unknown").result).toBe("incomplete");
    expect(replaced(undefined).result).toBe("incomplete");
  });
  test.each<[string, () => Transfer]>([
    ["sent to someone else", () => pay(CLIENT, STRANGER, "10")],
    ["sent from the account to itself", () => pay(ME, ME, "10")],
    ["one second before the period", () => pay(CLIENT, ME, "10", USDC, FROM - 1)],
    ["one second after the period", () => pay(CLIENT, ME, "10", USDC, TO + 1)],
  ])("%s is a problem and not counted", (_, make) => {
    const a = run({ listed: [pay(CLIENT2, ME, "250"), make()] });
    expect(a.result).toBe("problem");
    expect(levels(a, "payments")).toEqual(["problem"]);
    expect(a.payers.map((p) => p.address)).toEqual([CLIENT2]);
    expect(a.payments.map((p) => p.counted)).toContain(false);
  });
  test("the first and last second of the period count", () => {
    expect(run({ listed: [pay(CLIENT, ME, "1", USDC, FROM), pay(CLIENT, ME, "1", USDC, TO)] }).result).toBe("clear");
  });
});

test("a lookalike token is a problem and left out of all totals", () => {
  const a = run({ listed: [pay(CLIENT, ME, "1000", FAKE), pay(CLIENT2, ME, "250")] });
  expect(a.result).toBe("problem");
  expect(levels(a, "token")).toEqual(["problem"]);
  expect(a.payers.map((p) => p.address)).toEqual([CLIENT2]);
  expect(a.months.map((m) => m.totals)).toEqual([{ USDC: parseAmount("250") }]);
});

describe("money sent straight back", () => {
  test.each<[string, string, "warning" | "note"]>([
    ["exactly 10%", "100", "warning"], ["just under 10%", "99.9999999", "note"], ["more than was paid", "5000", "warning"],
  ])("%s", (_, amount, level) => {
    const a = paid1000(pay(ME, CLIENT, amount));
    expect(levels(a, "direct-loop")).toEqual([level]);
    expect(a.result).toBe(level === "warning" ? "warning" : "clear");
  });
  test("several small amounts add up", () => {
    expect(paid1000(pay(ME, CLIENT, "50"), pay(ME, CLIENT, "50")).result).toBe("warning");
  });
  test("5 XLM is a note, any more is a warning", () => {
    expect(levels(paid1000(pay(ME, CLIENT, "5", XLM)), "direct-loop")).toEqual(["note"]);
    expect(levels(paid1000(pay(ME, CLIENT, "5.0000001", XLM)), "direct-loop")).toEqual(["warning"]);
  });
  test("any amount of a token that can't be compared is a warning", () => {
    expect(paid1000(pay(ME, CLIENT, "0.0000001", FAKE)).result).toBe("warning");
    expect(paid1000(pay(ME, CLIENT, "1", EURC)).result).toBe("warning");
  });
  test("counts after the period, and up to 90 days before it", () => {
    expect(paid1000(pay(ME, CLIENT, "500", USDC, TO + 100)).result).toBe("warning");
    expect(paid1000(pay(ME, CLIENT, "500", USDC, FROM - 90 * DAY)).result).toBe("warning");
    expect(paid1000(pay(ME, CLIENT, "500", USDC, FROM - 91 * DAY)).result).toBe("clear");
  });
  test("paying someone unrelated is fine", () => expect(paid1000(pay(ME, STRANGER, "900")).result).toBe("clear"));
});

describe("money sent round through one account", () => {
  const T = FROM + DAY;
  const loop = (change?: Scenario["change"], via = MIDDLE) => run({
    listed: [pay(CLIENT, ME, "480")], others: [pay(ME, via, "500", USDC, T), pay(via, CLIENT, "500", USDC, T + 60)], change,
  });
  test("is a warning that names the middle account", () => {
    const a = loop();
    expect(a.result).toBe("warning");
    expect(a.findings.find((f) => f.level === "warning")).toMatchObject({ check: "one-step-loop", via: MIDDLE, payer: CLIENT });
  });
  test("compares the smaller side with 10% of what was paid", () => {
    const small = (out: string, back: string) => paid1000(pay(ME, MIDDLE, out, USDC, T), pay(MIDDLE, CLIENT, back, USDC, T + 1));
    expect(levels(small("5000", "100"), "one-step-loop")).toEqual(["warning"]);
    expect(levels(small("5000", "99.9999999"), "one-step-loop")).toEqual(["note"]);
    expect(levels(small("99.9999999", "5000"), "one-step-loop")).toEqual(["note"]);
  });
  test("counts in either order, so a friend can't front the money and be repaid", () => {
    expect(paid1000(pay(MIDDLE, CLIENT, "500", USDC, T), pay(ME, MIDDLE, "500", USDC, T + 1)).result).toBe("warning");
  });
  test("through a busy account can't be judged, unless it's small", () => {
    const a = loop((i) => { i.busy[MIDDLE] = true; });
    expect(a.result).toBe("incomplete");
    expect(levels(a, "one-step-loop")).toEqual(["unknown"]);
    const small = run({ listed: [pay(CLIENT, ME, "1000")], others: [pay(ME, MIDDLE, "50", USDC, T), pay(MIDDLE, CLIENT, "50", USDC, T)], change: (i) => { i.busy[MIDDLE] = true; } });
    expect([small.result, ...levels(small, "one-step-loop")]).toEqual(["clear", "note"]);
  });
  test("can't be split across many accounts", () => {
    const via = [..."FGHIJKLMNOP"].map((l) => "G" + l.repeat(55));
    const split = (each: string, asset = USDC, accounts = via) => paid1000(...accounts.flatMap((x) => [pay(ME, x, each, asset, T), pay(x, CLIENT, each, asset, T + 1)]));
    expect(split("90").result).toBe("warning");
    expect(split("90").findings.filter((f) => f.level === "warning")).toHaveLength(11);
    expect(split("4", XLM, via.slice(0, 2)).result).toBe("warning");
    expect(split("9").result).toBe("clear");
  });
  test("adds up with money sent straight back", () => {
    const a = paid1000(pay(ME, CLIENT, "60"), pay(ME, MIDDLE, "60", USDC, T), pay(MIDDLE, CLIENT, "60", USDC, T + 1));
    expect([a.result, ...levels(a, "direct-loop"), ...levels(a, "one-step-loop")]).toEqual(["warning", "warning", "warning"]);
  });
  test("adds up with a busy route too, without calling it a warning", () => {
    const a = run({ listed: [pay(CLIENT, ME, "1000")], others: [pay(ME, CLIENT, "60"), pay(ME, MIDDLE, "60", USDC, T), pay(MIDDLE, CLIENT, "60", USDC, T + 1)], change: (i) => { i.busy[MIDDLE] = true; } });
    expect([a.result, ...levels(a, "direct-loop"), ...levels(a, "one-step-loop")]).toEqual(["incomplete", "note", "unknown"]);
  });
  test("stays a warning if we can't tell whether the account is busy", () => {
    expect(loop((i) => { i.busy[MIDDLE] = "unknown"; }).result).toBe("warning");
    expect(loop((i) => { i.busy = {}; }).result).toBe("warning");
  });
  test("through a contract can't be judged", () => {
    expect(loop((i) => { i.busy[POOL] = "unknown"; }, POOL).result).toBe("incomplete");
  });
  test("is found when the token changes on the way", () => {
    expect(paid1000(pay(ME, MIDDLE, "500", USDC, T), pay(MIDDLE, CLIENT, "900", XLM, T + 1)).result).toBe("warning");
    expect(paid1000(pay(ME, MIDDLE, "500", USDC, T), pay(MIDDLE, CLIENT, "5", XLM, T + 1)).result).toBe("clear");
  });
  test("can't be hidden behind a tiny payment in the same token", () => {
    expect(paid1000(pay(ME, MIDDLE, "500", USDC, T), pay(MIDDLE, CLIENT, "0.0000001", USDC, T + 1), pay(MIDDLE, CLIENT, "900", XLM, T + 2)).result).toBe("warning");
  });
  test("is found when the middle account closes into the payer", () => {
    expect(paid1000(pay(ME, MIDDLE, "10", XLM, T), pay(MIDDLE, CLIENT, null, XLM, T + 1, "merge")).result).toBe("warning");
  });
  test("middleAccounts lists only accounts that touch both sides", () => {
    const input = build({ listed: [pay(CLIENT, ME, "480")], others: [pay(ME, MIDDLE, "1"), pay(MIDDLE, CLIENT, "1"), pay(ME, STRANGER, "1"), pay(ME, CLIENT, "1")] });
    expect(middleAccounts(input.history, input.payerHistories, ME)).toEqual([MIDDLE]);
  });
});

describe("who created the payer", () => {
  const origin = (value: ReturnType<typeof build>["origins"][string]) => run({ listed: [pay(CLIENT, ME, "10")], change: (i) => { i.origins[CLIENT] = value; } });
  test("the freelancer is a warning; too old is a note; unreadable is not a pass", () => {
    expect(origin({ kind: "created-by", funder: ME }).result).toBe("warning");
    expect(origin({ kind: "older" }).result).toBe("clear");
    expect(levels(origin({ kind: "older" }), "origin")).toEqual(["note"]);
    expect(origin({ kind: "unknown" }).result).toBe("incomplete");
  });
});

describe("confirmations", () => {
  const confirmed = (value: ReturnType<typeof build>["confirmations"][string]) => run({
    listed: [pay(CLIENT, ME, "10", USDC, FROM + 1), pay(CLIENT, ME, "10", USDC, FROM + 500)], change: (i) => { i.confirmations[CLIENT] = value; },
  });
  test("none is a note, and the payer isn't counted as confirmed", () => {
    const a = confirmed(null);
    expect([a.result, a.confirmedPayers, a.payers.length]).toEqual(["clear", 0, 1]);
    expect(levels(a, "confirmation")).toEqual(["note"]);
  });
  test("a later payment isn't covered by an earlier confirmation", () => {
    const a = confirmed({ since: FROM, until: FROM + 499, confirmedAt: FROM + 499 });
    expect(a.confirmedPayers).toBe(0);
    expect(levels(a, "confirmation")).toEqual(["note"]);
    expect(confirmed({ since: FROM + 1, until: FROM + 500, confirmedAt: TO }).confirmedPayers).toBe(1);
    expect(confirmed({ since: FROM + 2, until: FROM + 500, confirmedAt: TO }).confirmedPayers).toBe(0);
  });
  test("unreadable is not a pass", () => {
    expect(confirmed("unknown")).toMatchObject({ result: "incomplete", confirmedPayers: 0 });
  });
});

describe("missing history", () => {
  test("of a payer means not fully checked", () => {
    expect(run({ listed: honest(), change: (i) => { i.payerHistories[CLIENT] = null; } }).result).toBe("incomplete");
    expect(run({ listed: honest(), change: (i) => { delete i.payerHistories[CLIENT]; } }).result).toBe("incomplete");
    expect(run({ listed: honest(), change: (i) => { i.payerHistories[CLIENT]!.complete = false; } }).result).toBe("incomplete");
  });
  test("of the account doesn't hide a loop that was found", () => {
    const a = run({ listed: [pay(CLIENT, ME, "1000")], others: [pay(ME, CLIENT, "500")], change: (i) => { i.history.complete = false; } });
    expect(a.result).toBe("warning");
    expect(a.findings.map((f) => f.level)).toContain("unknown");
  });
  test("of the account alone means not fully checked", () => {
    expect(run({ listed: honest(), change: (i) => { i.history.complete = false; } }).result).toBe("incomplete");
  });
});

test("payments left out are counted, but not spam tokens, other periods or your own transfers", () => {
  const a = paid1000(
    pay(STRANGER, ME, "20"), pay(CLIENT, ME, "5.5"), pay(STRANGER, ME, "9", FAKE), pay(ME, ME, "7"),
    pay(STRANGER, ME, "1", USDC, FROM - 1), pay(STRANGER, ME, "1", USDC, TO + 1),
  );
  const note = a.findings.find((f) => f.check === "left-out")!;
  expect([note.level, note.transferIds.length]).toEqual(["note", 2]);
  expect(note.message).toContain("2 payments");
  expect(note.message).toContain("25.50 USDC");
});

test("months are UTC", () => {
  const a = run({ listed: [pay(CLIENT, ME, "1", USDC, Date.UTC(2026, 10, 30, 23, 59, 59) / 1000), pay(CLIENT, ME, "2", EURC, Date.UTC(2026, 11, 1) / 1000)] });
  expect(a.months).toEqual([{ month: "2026-11", totals: { USDC: parseAmount("1") } }, { month: "2026-12", totals: { EURC: parseAmount("2") } }]);
});

test("the look-back is 90 days", () => {
  expect(windowStart(build({ listed: honest() }).statement)).toBe(FROM - 7_776_000);
});

test("nothing claims more than was checked", () => {
  expect(RESULT_TEXT).toEqual({ problem: "Problem found", warning: "Warning signs found", incomplete: "Not fully checked", clear: "No warning signs found" });
  const messages = [...seen.flatMap((a) => a.findings.map((f) => f.message)), ...CANNOT_SEE];
  expect(messages.length).toBeGreaterThan(200);
  for (const message of messages) expect(message).not.toMatch(/genuine|verified income|undefined|\[object/i);
});

test("one payment isn't described as several", () => {
  const found = (listed: Transfer[]) => run({ listed }).findings.find((f) => f.check === "payments")!.message;
  expect(found([pay(CLIENT, ME, "1")])).toBe("The payment was found on the ledger.");
  expect(found(honest())).toBe("All 2 payments were found on the ledger.");
});

test("with no counted payments, the payer checks don't claim to have passed", () => {
  const a = run({ listed: [pay(CLIENT, ME, "100", FAKE)] });
  for (const check of ["direct-loop", "one-step-loop", "origin", "confirmation"] as const) expect(levels(a, check)).toEqual(["note"]);
  expect(a.findings.map((f) => f.message).join()).not.toContain("Every payer");
});

test("an unconfirmed payer that looks like an exchange is pointed out", () => {
  const note = (busy: boolean | "unknown", confirmed: boolean) => run({
    listed: [pay(CLIENT, ME, "100")], change: (i) => { i.busy[CLIENT] = busy; if (!confirmed) i.confirmations[CLIENT] = null; },
  });
  const message = (a: Analysis) => a.findings.find((f) => f.check === "confirmation")!.message;
  expect(message(note(true, false))).toContain("exchange");
  expect(note(true, false).result).toBe("clear");
  expect(message(note(false, false))).not.toContain("exchange");
  expect(message(note("unknown", false))).not.toContain("exchange");
  expect(message(note(true, true))).not.toContain("exchange");
});

describe("after review", () => {
  test("a payment back that only the payer's history shows is still found", () => {
    const back = pay(ME, CLIENT, "500");
    const a = run({ listed: [pay(CLIENT, ME, "1000")], change: (i) => { i.payerHistories[CLIENT]!.transfers.push(back); i.history.complete = false; } });
    expect([a.result, ...levels(a, "direct-loop")]).toEqual(["warning", "warning", "unknown"]);
  });
  test("an account the freelancer created is a warning whatever its first record says", () => {
    for (const origin of [{ kind: "older" }, { kind: "created-by", funder: STRANGER }] as const) {
      const a = run({ listed: [pay(CLIENT, ME, "1000")], others: [pay(ME, CLIENT, "0", XLM, FROM, "create")], change: (i) => { i.origins[CLIENT] = origin; } });
      expect([a.result, ...levels(a, "origin")]).toEqual(["warning", "warning"]);
    }
  });
  test("checks that couldn't run don't say they passed", () => {
    const cut = run({ listed: honest(), change: (i) => { i.history.complete = false; i.history.coveredFrom = Date.UTC(2026, 10, 1) / 1000; } });
    for (const check of ["direct-loop", "one-step-loop", "left-out"] as const) expect(levels(cut, check)).toEqual(["unknown"]);
    expect(cut.findings.filter((f) => f.level === "unknown").every((f) => f.message.includes("1 November 2026"))).toBe(true);
    const unread = run({ listed: honest(), change: (i) => { for (const id of i.statement.payments) i.listed[id] = "unknown"; } });
    expect(levels(unread, "token")).toEqual(["unknown"]);
    const missing = run({ listed: honest(), change: (i) => { for (const id of i.statement.payments) i.listed[id] = "missing"; } });
    expect(levels(missing, "token")).toEqual(["note"]);
  });
  test("a payer's missing dates are named", () => {
    const a = run({ listed: honest(), change: (i) => { Object.assign(i.payerHistories[CLIENT]!, { complete: false, coveredFrom: Date.UTC(2026, 10, 2) / 1000 }); } });
    expect(a.findings.find((f) => f.level === "unknown")!.message).toContain("2 November 2026");
  });
  test("payers past the first 20 are described correctly", () => {
    const listed = [..."BCDEFGHIJKLMNOPQRSTUV"].map((l) => pay("G" + l.repeat(55), ME, "1"));
    const a = run({ listed, change: (i) => { delete i.payerHistories["G" + "V".repeat(55)]; } });
    const f = a.findings.filter((x) => x.level === "unknown");
    expect(f.map((x) => x.message)).toEqual([expect.stringContaining("first 20 payers")]);
  });
  test("money set aside for a payer to claim counts as sent back, but never as income", () => {
    expect(paid1000(pay(ME, CLIENT, "500", USDC, FROM, "claimable")).result).toBe("warning");
    expect(levels(paid1000(pay(STRANGER, ME, "500", USDC, FROM, "claimable")), "left-out")).toEqual(["ok"]);
    const a = run({ listed: [pay(CLIENT, ME, "500", USDC, FROM, "claimable")] });
    expect([a.result, a.payers.length]).toEqual(["problem", 0]);
  });
  test("the limits mention the look-back, trades and longer routes", () => {
    const all = CANNOT_SEE.join(" ");
    for (const words of ["90 days", "trade", "two or more accounts", "exchange"]) expect(all).toContain(words);
  });
});
