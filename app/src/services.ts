import { HorizonReader, NETWORKS, PaidtrailContract, loadAnalysis, type Signer } from "@paidtrail/stellar";
import type { History } from "@paidtrail/core";
import { shortAddress } from "@paidtrail/core";
import type { Load } from "./useAnalysis.ts";

export type Wallet = {
  connect(): Promise<string>;
  /** The network passphrase, or null if the wallet doesn't say. */
  network(): Promise<string | null>;
  signTransaction: Signer["signTransaction"];
};

/** What the create and confirm pages need from outside. Tests pass their own. */
export type Services = {
  wallet: Wallet;
  history(account: string, since: number): Promise<History>;
  load: Load;
  contract: Pick<PaidtrailContract, "confirmation" | "confirm" | "withdraw" | "publish" | "cancel" | "record">;
  now(): number;
};

/** Loads the wallet library only when someone connects, because it's large. */
const kit = async () => (await import("./wallet.ts")).startKit();

export const defaultServices: Services = {
  wallet: {
    connect: async () => (await (await kit()).authModal()).address,
    network: async () => (await kit()).getNetwork().then((n) => n.networkPassphrase, () => null),
    signTransaction: async (xdr, options) => (await kit()).signTransaction(xdr, options),
  },
  history: (account, since) => new HorizonReader("testnet").history(account, since),
  load: loadAnalysis,
  contract: new PaidtrailContract("testnet"),
  now: () => Math.floor(Date.now() / 1000),
};

/** Connects, and explains itself if the account can't be used here. */
export async function connect({ wallet }: Services, needed?: string): Promise<Signer> {
  let address: string;
  try {
    address = await wallet.connect();
  } catch {
    throw new Error("No wallet was connected. You can try again.");
  }
  if (!/^G[A-Z2-7]{55}$/.test(address)) throw new Error("This wallet uses a smart account, which Paidtrail can't use yet. Connect one whose address starts with G.");
  if (needed && address !== needed) throw new Error(`This request is for ${shortAddress(needed)}, but your wallet is using ${shortAddress(address)}. Switch accounts in your wallet, then connect again.`);
  return { address, signTransaction: wallet.signTransaction };
}

/** Checks the network, then signs and sends. Turns failures into something a person can act on. */
export async function send({ wallet }: Services, action: () => Promise<string>): Promise<string> {
  const network = await wallet.network();
  if (network && network !== NETWORKS.testnet.passphrase) throw new Error("Your wallet is on another network. Switch it to Testnet, then try again. Nothing was sent.");
  try {
    return await action();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
    if (/declin|reject|denied|cancell?ed|user clos|closed the/i.test(detail)) throw new Error("The request was refused in your wallet, so nothing was sent. You can try again.");
    throw new Error(`It didn't go through. You can try again. Details: ${detail.slice(0, 160)}`);
  }
}
