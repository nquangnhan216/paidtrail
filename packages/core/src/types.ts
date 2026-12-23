export type Network = "testnet" | "public";

/** XLM, the network's own currency, has no issuer. */
export type Asset = { code: string; issuer: string | null };

/** One movement of money. `amount` is null when the ledger record doesn't state it. */
export type Transfer = {
  id: string;
  opId: string;
  txHash: string;
  /** Unix seconds. */
  at: number;
  from: string;
  to: string;
  asset: Asset;
  amount: bigint | null;
  kind: "payment" | "create" | "merge" | "contract" | "claimable";
};

/** What a statement link carries. It holds no amounts: those are read from the ledger. */
export type Statement = {
  v: 1;
  network: Network;
  contract: string;
  account: string;
  from: number;
  to: number;
  payments: string[];
  name?: string;
  issued: number;
};
