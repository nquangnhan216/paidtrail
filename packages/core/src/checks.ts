import { formatAmount, isTrusted, parseAmount } from "./amount.ts";
import type { Asset, Statement, Transfer } from "./types.ts";

/** An account's movements. `complete` is false if any inside the window may be missing. */
export type History = { account: string; transfers: Transfer[]; complete: boolean; coveredFrom: number };
export type Origin = { kind: "created-by"; funder: string } | { kind: "older" } | { kind: "unknown" };
export type Listed = Transfer | "missing" | "failed" | "unknown";
export type Confirmation = { since: number; until: number; confirmedAt: number };
export type StatementRecord = { publishedAt: number; expiresAt: number; cancelled: boolean };

/** Everything read from the ledger. "unknown" and null histories mean it couldn't be read. */
export type AnalysisInput = {
  statement: Statement;
  /** A preview skips the statement check, because nothing has been published yet. */
  mode: "statement" | "preview";
  history: History;
  listed: Record<string, Listed>;
  payerHistories: Record<string, History | null>;
  origins: Record<string, Origin>;
  busy: Record<string, boolean | "unknown">;
  confirmations: Record<string, Confirmation | null | "unknown">;
  record: StatementRecord | null | "unknown";
  now: number;
};

export type Level = "problem" | "warning" | "unknown" | "note" | "ok";
export type CheckId = "statement" | "payments" | "token" | "direct-loop" | "one-step-loop" | "origin" | "confirmation" | "left-out";
export type Finding = { check: CheckId; level: Level; message: string; payer?: string; via?: string; transferIds: string[] };
export type Totals = Record<string, bigint>;
export type PayerSummary = { address: string; totals: Totals; count: number; confirmed: boolean };
export type Analysis = {
  result: "problem" | "warning" | "incomplete" | "clear";
  findings: Finding[];
  payers: PayerSummary[];
  confirmedPayers: number;
  months: { month: string; totals: Totals }[];
  /** Every listed payment that was found. Only counted ones are in the totals. */
  payments: (Transfer & { counted: boolean })[];
  checkedAt: number;
};

export const RESULT_TEXT: Record<Analysis["result"], string> = {
  problem: "Problem found",
  warning: "Warning signs found",
  incomplete: "Not fully checked",
  clear: "No warning signs found",
};

/** What these checks can't see. Shown with every result. */
export const CANNOT_SEE = [
  "Money that went through an exchange. Exchanges mix everyone's money, so the trail stops there.",
  "Money that went through two or more accounts on its way back to a payer.",
  "Agreements or cash payments made outside Stellar.",
  "Who really controls an account, including whether a payer is a friend or a second account of the same person.",
];

const LOOK_BACK = 90 * 86_400;
const SMALL_XLM = parseAmount("5");
/** Stands in for an amount the ledger record doesn't state: always over any limit. */
const UNSTATED = 10n ** 30n;

export const windowStart = (s: Statement): number => s.from - LOOK_BACK;
export const shortAddress = (address: string): string => `${address.slice(0, 4)}…${address.slice(-4)}`;
export const formatTotals = (totals: Totals): string =>
  Object.entries(totals).map(([code, units]) => `${formatAmount(units)} ${code}`).join(" and ") || "nothing";

const add = (totals: Totals, code: string, units: bigint) => { totals[code] = (totals[code] ?? 0n) + units; };
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
const ids = (transfers: Transfer[]) => transfers.map((t) => t.id);

// ---------- Following money ----------

type Flow = Map<string, { asset: Asset; units: bigint }>;

function flowOf(transfers: Transfer[]): Flow {
  const flow: Flow = new Map();
  for (const t of transfers) {
    const units = t.amount ?? UNSTATED;
    if (units === 0n) continue;
    const key = `${t.asset.code}:${t.asset.issuer}`;
    flow.set(key, { asset: t.asset, units: (flow.get(key)?.units ?? 0n) + units });
  }
  return flow;
}

const describeFlow = (flow: Flow) => [...flow.values()]
  .map(({ asset, units }) => (units >= UNSTATED ? `an unstated amount of ${asset.code}` : `${formatAmount(units)} ${asset.code}`))
  .join(" and ");

/** True if this much of a token matters, given what the payer paid in trusted tokens. */
function matters(asset: Asset, units: bigint, paid: Totals, trusted: (a: Asset) => boolean): boolean {
  const paidInSame = trusted(asset) ? paid[asset.code] ?? 0n : 0n;
  if (paidInSame > 0n) return units * 10n >= paidInSame;
  if (asset.issuer === null) return units > SMALL_XLM;
  return units > 0n;
}

/** Accounts that were paid by `account` and also paid one of the payers. */
export function middleAccounts(history: History, payerHistories: Record<string, History | null>, account: string): string[] {
  const paidByAccount = new Set(history.transfers.filter((t) => t.from === account).map((t) => t.to));
  const found = new Set<string>();
  for (const [payer, payerHistory] of Object.entries(payerHistories))
    for (const t of payerHistory?.transfers ?? [])
      if (t.to === payer && t.from !== account && t.from !== payer && paidByAccount.has(t.from)) found.add(t.from);
  return [...found];
}

// ---------- The checks ----------

function checkStatement({ mode, record, now }: AnalysisInput): Finding[] {
  if (mode === "preview") return [];
  const finding = (level: Level, message: string): Finding[] => [{ check: "statement", level, message, transferIds: [] }];
  if (record === "unknown") return finding("unknown", "Couldn't check whether the account's owner published this statement.");
  if (!record) return finding("problem", "The account's owner never published this statement. The link may have been edited.");
  if (record.cancelled) return finding("problem", "The account's owner cancelled this statement.");
  if (record.expiresAt <= now) return finding("problem", "This statement has expired. Ask for a new one.");
  return finding("ok", "Published by the owner of the account, and unchanged since.");
}

function checkPayments({ statement: s, listed }: AnalysisInput, valid: Transfer[]): Finding[] {
  const findings: Finding[] = [];
  const report = (level: Level, id: string, message: string) => findings.push({ check: "payments", level, message, transferIds: [id] });
  for (const id of s.payments) {
    const t = listed[id] ?? "unknown";
    if (t === "unknown") report("unknown", id, `Couldn't look up payment ${id}.`);
    else if (t === "missing") report("problem", id, `Payment ${id} isn't on the ledger.`);
    else if (t === "failed") report("problem", id, `Payment ${id} failed, so no money moved.`);
    else if (t.to !== s.account) report("problem", id, `Payment ${id} went to a different account.`);
    else if (t.from === s.account) report("problem", id, `Payment ${id} is the account paying itself.`);
    else if (t.at < s.from || t.at > s.to) report("problem", id, `Payment ${id} is outside the statement's period.`);
  }
  if (!findings.length)
    findings.push({ check: "payments", level: "ok", message: valid.length === 1 ? "The payment was found on the ledger." : `All ${valid.length} payments were found on the ledger.`, transferIds: [] });
  return findings;
}

function checkToken(found: Transfer[], trusted: (a: Asset) => boolean): Finding[] {
  const bad = found.filter((t) => !trusted(t.asset));
  if (!bad.length) return [{ check: "token", level: "ok", message: "Paid in USDC or EURC issued by Circle.", transferIds: [] }];
  const codes = [...new Set(bad.map((t) => t.asset.code))].join(", ");
  return [{
    check: "token", level: "problem", transferIds: ids(bad),
    message: `${plural(bad.length, "payment")} used a token that isn't USDC or EURC from Circle, even if the name matches (${codes}). Not counted.`,
  }];
}

type Payer = PayerSummary & { payments: Transfer[] };

function checkDirectLoop(input: AnalysisInput, payers: Payer[], trusted: (a: Asset) => boolean): Finding[] {
  const { statement: s, history } = input;
  const findings: Finding[] = [];
  for (const { address: payer, totals } of payers) {
    const back = history.transfers.filter((t) => t.from === s.account && t.to === payer && t.at >= windowStart(s));
    const flow = flowOf(back);
    if (!flow.size) continue;
    const warn = [...flow.values()].some(({ asset, units }) => matters(asset, units, totals, trusted));
    findings.push({
      check: "direct-loop", level: warn ? "warning" : "note", payer, transferIds: ids(back),
      message: `The freelancer sent ${describeFlow(flow)} to this payer, who paid them ${formatTotals(totals)}.${warn ? "" : " That's a small amount."}`,
    });
  }
  if (!history.complete)
    findings.push({ check: "direct-loop", level: "unknown", message: "Some of the freelancer's own history couldn't be read, so money sent back may be missing here.", transferIds: [] });
  if (!findings.length) findings.push({ check: "direct-loop", level: "ok", message: "The freelancer sent nothing back to any payer.", transferIds: [] });
  return findings;
}

function checkOneStepLoop(input: AnalysisInput, payers: Payer[], trusted: (a: Asset) => boolean): Finding[] {
  const { statement: s, history, payerHistories, busy } = input;
  const findings: Finding[] = [];
  const recent = (t: Transfer) => t.at >= windowStart(s);
  for (const { address: payer, totals } of payers) {
    const payerHistory = payerHistories[payer] ?? null;
    if (!payerHistory?.complete)
      findings.push({
        check: "one-step-loop", level: "unknown", payer, transferIds: [],
        message: payer.startsWith("C")
          ? "This payer is a contract, so we couldn't check where its money came from."
          : "Some of this payer's history couldn't be read, so we couldn't fully check where their money came from.",
      });
    if (!payerHistory) continue;
    for (const via of middleAccounts(history, { [payer]: payerHistory }, s.account)) {
      const sent = history.transfers.filter((t) => t.from === s.account && t.to === via && recent(t));
      const first = Math.min(...sent.map((t) => t.at));
      const passedOn = payerHistory.transfers.filter((t) => t.from === via && t.to === payer && t.at >= first);
      const [out, into] = [flowOf(sent), flowOf(passedOn)];
      if (!out.size || !into.size) continue;
      const large = [...out].some(([outKey, a]) => [...into].some(([inKey, b]) =>
        outKey === inKey
          ? matters(a.asset, a.units < b.units ? a.units : b.units, totals, trusted)
          : matters(a.asset, a.units, totals, trusted) && matters(b.asset, b.units, totals, trusted)));
      const level: Level = !large || busy[via] === true ? "note" : via.startsWith("C") ? "unknown" : "warning";
      const ending = !large ? " That's a small amount."
        : busy[via] === true ? " That account is busy, like an exchange, so this may be a coincidence."
        : level === "unknown" ? " It's a contract that many people may use, such as a trading pool, so we can't tell if this is a loop." : "";
      findings.push({
        check: "one-step-loop", level, payer, via, transferIds: ids([...sent, ...passedOn]),
        message: `The freelancer sent ${describeFlow(out)} to ${shortAddress(via)}, which then sent ${describeFlow(into)} to this payer.${ending}`,
      });
    }
  }
  if (!findings.length) findings.push({ check: "one-step-loop", level: "ok", message: "No money went from the freelancer to a payer through one other account.", transferIds: [] });
  return findings;
}

function checkOrigin({ statement: s, origins }: AnalysisInput, payers: Payer[]): Finding[] {
  const findings: Finding[] = [];
  const report = (level: Level, payer: string, message: string) => findings.push({ check: "origin", level, payer, message, transferIds: [] });
  for (const { address: payer } of payers) {
    const origin = origins[payer] ?? { kind: "unknown" };
    if (origin.kind === "unknown") report("unknown", payer, "Couldn't check who created this payer's account.");
    else if (origin.kind === "older") report("note", payer, "This payer's account is older than the history we can read, so we can't see who created it.");
    else if (origin.funder === s.account) report("warning", payer, "The freelancer created this payer's account.");
  }
  if (!findings.length) findings.push({ check: "origin", level: "ok", message: "The freelancer didn't create any payer's account.", transferIds: [] });
  return findings;
}

function checkConfirmations({ confirmations, busy }: AnalysisInput, payers: Payer[]): Finding[] {
  const findings: Finding[] = [];
  for (const { address: payer, confirmed, payments } of payers) {
    if (confirmed) continue;
    const value = confirmations[payer] ?? null;
    const outside = value && value !== "unknown" ? payments.filter((t) => t.at < value.since || t.at > value.until) : [];
    findings.push({
      check: "confirmation", level: value === "unknown" ? "unknown" : "note", payer, transferIds: ids(outside),
      message: value === "unknown" ? "Couldn't check whether this payer confirmed."
        : value ? `This payer's confirmation doesn't cover ${outside.length} of their ${plural(payments.length, "payment")}.`
        : `This payer hasn't confirmed that their payments were for work.${busy[payer] === true ? " It's a busy account, like an exchange. People can also withdraw their own money from an exchange, so ask who sent this." : ""}`,
    });
  }
  if (!findings.length) findings.push({ check: "confirmation", level: "ok", message: "Every payer confirmed that their payments were for work.", transferIds: [] });
  return findings;
}

function checkLeftOut({ statement: s, history }: AnalysisInput, trusted: (a: Asset) => boolean): Finding[] {
  const listed = new Set(s.payments);
  const left = history.transfers.filter((t) =>
    t.to === s.account && t.from !== s.account && trusted(t.asset) && t.at >= s.from && t.at <= s.to && !listed.has(t.id));
  if (!left.length) return [{ check: "left-out", level: "ok", message: "No other USDC or EURC arrived in this period.", transferIds: [] }];
  const totals: Totals = {};
  for (const t of left) add(totals, t.asset.code, t.amount ?? 0n);
  return [{
    check: "left-out", level: "note", transferIds: ids(left),
    message: `${plural(left.length, "payment")} received in this period, ${formatTotals(totals)} in total, ${left.length === 1 ? "isn't" : "aren't"} listed as income.`,
  }];
}

// ---------- Putting it together ----------

function groupPayers(input: AnalysisInput, counted: Transfer[]): Payer[] {
  const payers = new Map<string, Payer>();
  for (const t of counted) {
    let payer = payers.get(t.from);
    if (!payer) payers.set(t.from, (payer = { address: t.from, totals: {}, count: 0, confirmed: false, payments: [] }));
    add(payer.totals, t.asset.code, t.amount!);
    payer.count += 1;
    payer.payments.push(t);
  }
  for (const payer of payers.values()) {
    const c = input.confirmations[payer.address];
    payer.confirmed = !!c && c !== "unknown" && payer.payments.every((t) => t.at >= c.since && t.at <= c.until);
  }
  return [...payers.values()];
}

function groupMonths(counted: Transfer[]): Analysis["months"] {
  const months = new Map<string, Totals>();
  for (const t of [...counted].sort((a, b) => a.at - b.at)) {
    const month = new Date(t.at * 1000).toISOString().slice(0, 7);
    if (!months.has(month)) months.set(month, {});
    add(months.get(month)!, t.asset.code, t.amount!);
  }
  return [...months].map(([month, totals]) => ({ month, totals }));
}

const PAYER_CHECKS = ["direct-loop", "one-step-loop", "origin", "confirmation"] as const;

export function analyse(input: AnalysisInput): Analysis {
  const { statement: s } = input;
  const trusted = (asset: Asset) => isTrusted(s.network, asset);
  const found = s.payments.map((id) => input.listed[id]).filter((t): t is Transfer => typeof t === "object");
  const valid = found.filter((t) => t.to === s.account && t.from !== s.account && t.at >= s.from && t.at <= s.to);
  const counted = valid.filter((t) => trusted(t.asset) && t.amount !== null);
  const payers = groupPayers(input, counted);

  const findings = [
    ...checkStatement(input),
    ...checkPayments(input, valid),
    ...checkToken(found, trusted),
    ...(payers.length
      ? [...checkDirectLoop(input, payers, trusted), ...checkOneStepLoop(input, payers, trusted), ...checkOrigin(input, payers), ...checkConfirmations(input, payers)]
      : PAYER_CHECKS.map((check): Finding => ({ check, level: "note", message: "No payment counts as income, so there was no payer to check.", transferIds: [] }))),
    ...checkLeftOut(input, trusted),
  ];
  const has = (level: Level) => findings.some((f) => f.level === level);
  return {
    result: has("problem") ? "problem" : has("warning") ? "warning" : has("unknown") ? "incomplete" : "clear",
    findings,
    payers: payers.map(({ payments: _, ...payer }) => payer),
    confirmedPayers: payers.filter((p) => p.confirmed).length,
    months: groupMonths(counted),
    payments: found.map((t) => ({ ...t, counted: counted.includes(t) })).sort((a, b) => a.at - b.at),
    checkedAt: input.now,
  };
}
