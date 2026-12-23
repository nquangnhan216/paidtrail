import type { Network } from "@paidtrail/core";

export type NetworkConfig = {
  horizon: string;
  /** Contract calls. Null where Paidtrail's contract isn't deployed. */
  rpc: string | null;
  passphrase: string;
  explorer: string;
  contract: string | null;
};

export const NETWORKS: Record<Network, NetworkConfig> = {
  testnet: {
    horizon: "https://horizon-testnet.stellar.org",
    rpc: "https://soroban-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
    explorer: "https://stellar.expert/explorer/testnet",
    contract: "CCZQQUJ6QC5I4FOAC4EYWB5H6QLSWP7SKTVXGBJCXIB2Z2B4ENWTH3L7",
  },
  public: {
    horizon: "https://horizon.stellar.org",
    rpc: null,
    passphrase: "Public Global Stellar Network ; September 2015",
    explorer: "https://stellar.expert/explorer/public",
    contract: null,
  },
};
