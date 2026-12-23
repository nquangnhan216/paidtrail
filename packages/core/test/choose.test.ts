import { expect, test } from "vitest";
import { choosePayments, type History } from "../src/index.ts";
import { CLIENT, FAKE, FROM, ME, TO, USDC, pay } from "./build.ts";

const history = (transfers: History["transfers"]): History => ({ account: ME, transfers, complete: true, coveredFrom: 0 });

test("chooses trusted payments received from others in the period", () => {
  const good = [pay(CLIENT, ME, "5", USDC, TO), pay(CLIENT, ME, "5", USDC, FROM)];
  const bad = [pay(ME, CLIENT, "5"), pay(ME, ME, "5"), pay(CLIENT, ME, "5", FAKE), pay(CLIENT, ME, "5", USDC, FROM - 1), pay(CLIENT, ME, "5", USDC, TO + 1), pay(CLIENT, ME, "0")];
  expect(choosePayments(history([...good, ...bad]), "testnet", FROM, TO)).toEqual({ ids: good.map((t) => t.id), total: 2 });
});

test("keeps the newest 200", () => {
  const many = Array.from({ length: 203 }, (_, i) => pay(CLIENT, ME, "1", USDC, FROM + i));
  const { ids, total } = choosePayments(history(many), "testnet", FROM, TO);
  expect([ids.length, total, ids.includes(many[2]!.id), ids.includes(many[3]!.id)]).toEqual([200, 203, false, true]);
});

test("money set aside to be claimed isn't offered as income", () => {
  expect(choosePayments(history([pay(CLIENT, ME, "5", USDC, TO, "claimable")]), "testnet", FROM, TO).total).toBe(0);
});
