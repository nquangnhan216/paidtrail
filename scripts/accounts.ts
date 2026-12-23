import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder, contract, type xdr } from "@stellar/stellar-sdk";
import { TRUSTED } from "@paidtrail/core";
import { NETWORKS, type Signer } from "@paidtrail/stellar";

const { horizon: url, passphrase } = NETWORKS.testnet;
const horizon = new Horizon.Server(url);
export const USDC = new Asset("USDC", TRUSTED.testnet[0]!.issuer!);

/** A throwaway testnet account. Its key exists only while the script runs. */
export class Account {
  readonly #keys = Keypair.random();
  readonly address = this.#keys.publicKey();
  readonly signer: Signer = { address: this.address, ...contract.basicNodeSigner(this.#keys, passphrase) };

  /** Creates an account with free test XLM from Friendbot. */
  static async open(...assets: Asset[]): Promise<Account> {
    const account = new Account();
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`https://friendbot.stellar.org/?addr=${account.address}`).catch(() => null);
      if (response?.ok) break;
      if (attempt === 4) throw new Error(`Friendbot, the testnet faucet, isn't answering (${response?.status ?? "offline"}). Try again in a few minutes.`);
      await new Promise((done) => setTimeout(done, attempt * 2_000));
    }
    if (assets.length) await account.submit(...assets.map((asset) => Operation.changeTrust({ asset })));
    return account;
  }

  /** Signs and sends a transaction, and returns its hash. */
  async submit(...operations: xdr.Operation[]): Promise<string> {
    const builder = new TransactionBuilder(await horizon.loadAccount(this.address), { fee: String(Number(BASE_FEE) * 100), networkPassphrase: passphrase });
    for (const operation of operations) builder.addOperation(operation);
    const transaction = builder.setTimeout(120).build();
    transaction.sign(this.#keys);
    try {
      return (await horizon.submitTransaction(transaction)).hash;
    } catch (error) {
      const codes = (error as { response?: { data?: { extras?: { result_codes?: unknown } } } }).response?.data?.extras?.result_codes;
      throw new Error(`Testnet refused a transaction: ${JSON.stringify(codes) ?? String(error)}`);
    }
  }

  /** Buys Circle's test USDC with test XLM on the testnet exchange. */
  buyUsdc(amount: string): Promise<string> {
    return this.submit(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "5000", destination: this.address, destAsset: USDC, destAmount: amount }));
  }

  pay(to: Account, amount: string, asset = USDC): Promise<string> {
    return this.submit(Operation.payment({ destination: to.address, asset, amount }));
  }
}
