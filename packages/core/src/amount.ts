import type { Asset, Network } from "./types.ts";

/** Stellar amounts have seven decimals, so 1 USDC is 10,000,000 units. */
const UNITS = 10_000_000n;

export function parseAmount(text: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text);
  if (!match) throw new Error(`Not a Stellar amount: ${JSON.stringify(text)}`);
  return BigInt(match[1]!) * UNITS + BigInt((match[2] ?? "").padEnd(7, "0"));
}

export function formatAmount(units: bigint): string {
  const whole = (units / UNITS).toString().replace(/\B(?=(\d{3})+$)/g, ",");
  const decimals = (units % UNITS).toString().padStart(7, "0").replace(/0{1,5}$/, "");
  return `${whole}.${decimals}`;
}

/** Issuers published by Circle, the company behind USDC and EURC. */
export const TRUSTED: Record<Network, readonly Asset[]> = {
  public: [
    { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" },
    { code: "EURC", issuer: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2" },
  ],
  testnet: [
    { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" },
    { code: "EURC", issuer: "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO" },
  ],
};

export const sameAsset = (a: Asset, b: Asset): boolean => a.code === b.code && a.issuer === b.issuer;

export const isTrusted = (network: Network, asset: Asset): boolean =>
  TRUSTED[network].some((trusted) => sameAsset(trusted, asset));
