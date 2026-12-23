import { useEffect, useState, type FormEvent } from "react";
import type { Network } from "@paidtrail/core";
import { checkAccount, type AccountCheck } from "@paidtrail/stellar";
import { Loading } from "../components/Loading.tsx";
import { Report } from "../components/Report.tsx";

type Outcome = AccountCheck | "empty" | "unreadable";
type Run = (network: Network, account: string) => Promise<Outcome>;
type Target = { network: Network; account: string };

const parse = (fragment: string): Target | null => {
  const match = /^(testnet|public)\.(G[A-Z2-7]{55})$/.exec(fragment);
  return match ? { network: match[1] as Network, account: match[2]! } : null;
};

/** The account is kept after the #, so it isn't sent to the web host. */
export function CheckPage({ fragment, run = checkAccount }: { fragment: string; run?: Run }) {
  const target = parse(fragment);
  return target ? <Checking key={fragment} {...target} run={run} /> : <Form />;
}

function Form() {
  const [fault, setFault] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fragment = `${data.get("network")}.${String(data.get("account")).trim()}`;
    if (parse(fragment)) location.hash = fragment;
    else setFault("That isn't a Stellar account. An account starts with G and has 56 letters and digits.");
  };
  return (
    <article className="sheet">
      <h1>Check any account</h1>
      <p className="lead">See the money trail for the USDC and EURC an account received in the last nine months. Nothing is published, and no wallet is needed.</p>
      <form className="form" onSubmit={submit} noValidate>
        <label htmlFor="account">Stellar account</label>
        <input id="account" name="account" autoComplete="off" spellCheck={false} aria-describedby={fault ? "account-fault" : undefined} aria-invalid={!!fault} />
        {fault && <p id="account-fault" className="fault" role="alert">{fault}</p>}
        <label htmlFor="network">Network</label>
        <select id="network" name="network" defaultValue="public"><option value="public">Main network (real money)</option><option value="testnet">Testnet</option></select>
        <button className="button">Check account</button>
      </form>
    </article>
  );
}

function Checking({ network, account, run }: Target & { run: Run }) {
  const [outcome, setOutcome] = useState<Outcome | "loading">("loading");
  useEffect(() => {
    let current = true;
    run(network, account).then((value) => { if (current) setOutcome(value); }, () => { if (current) setOutcome("unreadable"); });
    return () => { current = false; };
  }, [network, account, run]);

  if (outcome === "loading") return <Loading />;
  const again = <p><a href="/check">Check another account</a></p>;
  if (outcome === "empty")
    return <article className="sheet message"><h1>No USDC or EURC arrived in the last nine months</h1><p>This checker only follows USDC and EURC issued by Circle.</p>{again}</article>;
  if (outcome === "unreadable")
    return <article className="sheet message"><h1>Couldn't read this account's payments</h1><p>The account may not exist on this network, or Stellar's servers may be busy. Check the network and try again.</p>{again}</article>;
  const { analysis, from, to, total } = outcome;
  return (
    <>
      <Report analysis={analysis} network={network} account={account} from={from} to={to}>
        <p className="aside">Nobody published this. It treats every USDC and EURC payment received as income{total > 200 && `, using the newest 200 of ${total.toLocaleString("en-GB")}`}{network === "public" && ". Payers can only confirm on testnet for now, so none are confirmed here"}.</p>
      </Report>
      {again}
    </>
  );
}
