import {
  MAX_PAYERS, analyse, fingerprint, middleAccounts, windowStart,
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

  const known = new Map(history.transfers.map((t) => [t.id, t]));
  const lookedUp = await collect<Listed>(statement.payments.filter((id) => !known.has(id)), (id) => reader.payment(id));
  const listed = Object.fromEntries(statement.payments.map((id) => [id, known.get(id) ?? lookedUp[id]!]));

  const payers = [...new Set(Object.values(listed).flatMap((t) =>
    typeof t === "object" && t.to === statement.account && t.from !== statement.account ? [t.from] : []))].slice(0, MAX_PAYERS);
  const accounts = payers.filter((payer) => !isContract(payer));
  const [payerHistories, origins, confirmations] = await Promise.all([
    collect(accounts, (payer) => reader.history(payer, since)),
    collect(accounts, (payer) => reader.origin(payer)),
    contract ? collect(payers, (payer) => contract.confirmation(payer, statement.account)) : {},
  ]);
  const busy = await collect(middleAccounts(history, payerHistories, statement.account), (via) => reader.isBusy(via));

  return analyse({ statement, mode, history, listed, payerHistories, origins, busy, confirmations, record, now: deps.now() });
}
