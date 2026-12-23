import { contract } from "@stellar/stellar-sdk";
import type { Confirmation, StatementRecord } from "@paidtrail/core";
import { NETWORKS } from "./config.ts";

export type Signer = {
  address: string;
  signTransaction: (xdr: string, options?: { networkPassphrase?: string; address?: string }) => Promise<{ signedTxXdr: string; signerAddress?: string }>;
};

type Call<T> = Promise<contract.AssembledTransaction<T>>;
type Methods = {
  confirm(args: { payer: string; payee: string; since: bigint; until: bigint }): Call<unknown>;
  withdraw(args: { payer: string; payee: string }): Call<unknown>;
  get_confirmation(args: { payer: string; payee: string }): Call<{ since: bigint; until: bigint; confirmed_at: bigint } | undefined | null>;
  publish(args: { owner: string; hash: Uint8Array; expires_at: bigint }): Call<unknown>;
  cancel(args: { owner: string; hash: Uint8Array }): Call<unknown>;
  get_statement(args: { owner: string; hash: Uint8Array }): Call<{ published_at: bigint; expires_at: bigint; cancelled: boolean } | undefined | null>;
};
type Client = contract.Client & Methods;

const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Talks to Paidtrail's contract at the address built into this code. */
export class PaidtrailContract {
  readonly #options: { contractId: string; networkPassphrase: string; rpcUrl: string };
  #reader: Promise<Client> | undefined;

  constructor(network: "testnet") {
    const { contract: contractId, passphrase: networkPassphrase, rpc: rpcUrl } = NETWORKS[network];
    if (!contractId || !rpcUrl) throw new Error(`Paidtrail isn't deployed on ${network}`);
    this.#options = { contractId, networkPassphrase, rpcUrl };
  }

  /** Reads twice more after a failure, then gives up with "unknown". */
  async #read<T>(call: (client: Client) => Promise<T>): Promise<T | "unknown"> {
    for (const delay of [1_000, 3_000, null]) {
      try {
        this.#reader ??= contract.Client.from<Methods>(this.#options);
        return await call(await this.#reader);
      } catch {
        this.#reader = undefined;
        if (delay !== null) await pause(delay);
      }
    }
    return "unknown";
  }

  async #write(signer: Signer, call: (client: Client) => Call<unknown>): Promise<string> {
    const client = await contract.Client.from<Methods>({ ...this.#options, publicKey: signer.address, signTransaction: signer.signTransaction });
    const sent = await (await call(client)).signAndSend();
    if (sent.getTransactionResponse?.status !== "SUCCESS") throw new Error("Stellar didn't accept the transaction.");
    return sent.sendTransactionResponse!.hash;
  }

  confirmation(payer: string, payee: string): Promise<Confirmation | null | "unknown"> {
    return this.#read(async (client) => {
      const { result } = await client.get_confirmation({ payer, payee });
      return result ? { since: Number(result.since), until: Number(result.until), confirmedAt: Number(result.confirmed_at) } : null;
    });
  }

  record(owner: string, hash: string): Promise<StatementRecord | null | "unknown"> {
    return this.#read(async (client) => {
      const { result } = await client.get_statement({ owner, hash: fromHex(hash) });
      return result ? { publishedAt: Number(result.published_at), expiresAt: Number(result.expires_at), cancelled: result.cancelled } : null;
    });
  }

  confirm(signer: Signer, payee: string, since: number, until: number): Promise<string> {
    return this.#write(signer, (client) => client.confirm({ payer: signer.address, payee, since: BigInt(since), until: BigInt(until) }));
  }

  withdraw(signer: Signer, payee: string): Promise<string> {
    return this.#write(signer, (client) => client.withdraw({ payer: signer.address, payee }));
  }

  publish(signer: Signer, hash: string, expiresAt: number): Promise<string> {
    return this.#write(signer, (client) => client.publish({ owner: signer.address, hash: fromHex(hash), expires_at: BigInt(expiresAt) }));
  }

  cancel(signer: Signer, hash: string): Promise<string> {
    return this.#write(signer, (client) => client.cancel({ owner: signer.address, hash: fromHex(hash) }));
  }
}
