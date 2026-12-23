import { Networks, StellarWalletsKit } from "@creit.tech/stellar-wallets-kit";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";

let started = false;

export function startKit(): typeof StellarWalletsKit {
  if (!started) StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
  started = true;
  return StellarWalletsKit;
}
