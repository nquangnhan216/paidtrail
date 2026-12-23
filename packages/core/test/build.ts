import { parseAmount, type AnalysisInput, type Asset, type History, type Statement, type Transfer } from "../src/index.ts";

export const address = (letter: string) => "G" + letter.repeat(55);
export const ME = address("A"), CLIENT = address("B"), CLIENT2 = address("C"), MIDDLE = address("D"), STRANGER = address("E");
export const POOL = "C" + "D".repeat(55);

export const USDC: Asset = { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" };
export const EURC: Asset = { code: "EURC", issuer: "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO" };
export const FAKE: Asset = { code: "USDC", issuer: STRANGER };
export const XLM: Asset = { code: "XLM", issuer: null };

export const DAY = 86_400;
export const FROM = Date.UTC(2026, 9, 1) / 1000;
export const TO = Date.UTC(2026, 11, 20) / 1000;
export const NOW = TO + DAY;

let nextId = 1000;
export function pay(from: string, to: string, amount: string | null, asset: Asset = USDC, at = FROM + 10 * DAY, kind: Transfer["kind"] = "payment"): Transfer {
  const id = String(nextId++);
  return { id, opId: id, txHash: "tx" + id, at, from, to, asset, amount: amount === null ? null : parseAmount(amount), kind };
}

export type Scenario = {
  listed: Transfer[];
  /** Other transfers. Each lands in the history of every account it touches. */
  others?: Transfer[];
  change?: (input: AnalysisInput) => void;
};

/** An honest statement unless the scenario says otherwise: everything readable, published and confirmed. */
export function build({ listed, others = [], change }: Scenario): AnalysisInput {
  const all = [...listed, ...others];
  const history = (account: string): History => ({
    account, complete: true, coveredFrom: 0, transfers: all.filter((t) => t.from === account || t.to === account),
  });
  const payers = [...new Set(listed.map((t) => t.from))];
  const each = <T>(value: (payer: string) => T) => Object.fromEntries(payers.map((p) => [p, value(p)]));
  const statement: Statement = {
    v: 1, network: "testnet", contract: "C" + "A".repeat(55), account: ME, from: FROM, to: TO, payments: listed.map((t) => t.id), issued: TO + 60,
  };
  const input: AnalysisInput = {
    statement, mode: "statement", now: NOW,
    history: history(ME),
    listed: Object.fromEntries(listed.map((t) => [t.id, t])),
    payerHistories: each(history),
    origins: each(() => ({ kind: "created-by", funder: STRANGER })),
    busy: { [MIDDLE]: false },
    confirmations: each(() => ({ since: FROM, until: TO, confirmedAt: TO + 30 })),
    record: { publishedAt: TO + 90, expiresAt: NOW + 30 * DAY, cancelled: false },
  };
  change?.(input);
  return input;
}

export const honest = (): Transfer[] => [pay(CLIENT, ME, "1000"), pay(CLIENT2, ME, "250")];
