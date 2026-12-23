import { parseAmount, type Analysis, type Finding, type Statement } from "@paidtrail/core";
import { NETWORKS } from "@paidtrail/stellar";

export const ME = "G" + "A".repeat(55), CLIENT = "G" + "B".repeat(55), CLIENT2 = "G" + "C".repeat(55), MIDDLE = "G" + "D".repeat(55);
export const AT = Date.UTC(2026, 11, 24, 9, 30) / 1000;

export const statement: Statement = {
  v: 1, network: "testnet", contract: NETWORKS.testnet.contract!, account: ME, from: AT - 86_400, to: AT, payments: ["11", "12"], name: "Linh Trần", issued: AT + 5,
};

const usdc = { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" };
const payment = (id: string, from: string, amount: string) => ({ id, opId: id, txHash: "hash" + id, at: AT - 60, from, to: ME, asset: usdc, amount: parseAmount(amount), kind: "payment" as const, counted: true });
const ok: Finding = { check: "payments", level: "ok", message: "All 2 payments found on the ledger.", transferIds: [] };

export const analysis = (result: Analysis["result"], extra: Finding[] = []): Analysis => ({
  result, findings: [ok, ...extra],
  payers: [
    { address: CLIENT, totals: { USDC: parseAmount("1200") }, count: 1, confirmed: true },
    { address: CLIENT2, totals: { USDC: parseAmount("300") }, count: 1, confirmed: false },
  ],
  confirmedPayers: 1,
  months: [{ month: "2026-12", totals: { USDC: parseAmount("1500") } }],
  payments: [payment("11", CLIENT, "1200"), payment("12", CLIENT2, "300")],
  checkedAt: AT + 3600,
});
