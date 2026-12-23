import { useCallback, useEffect, useState } from "react";
import { formatAmount, isTrusted, shortAddress, type Confirmation, type Transfer } from "@paidtrail/core";
import type { Signer } from "@paidtrail/stellar";
import { Loading } from "../components/Loading.tsx";
import { formatDay, formatPeriod } from "../format.ts";
import { connect, defaultServices, send, type Services } from "../services.ts";

type Request = { payer: string; payee: string; since: number; until: number };

function parse(fragment: string): Request | null {
  const match = /^(G[A-Z2-7]{55})\.(G[A-Z2-7]{55})\.(\d{1,12})\.(\d{1,12})$/.exec(fragment);
  if (!match) return null;
  const request = { payer: match[1]!, payee: match[2]!, since: Number(match[3]), until: Number(match[4]) };
  return request.since <= request.until && request.payer !== request.payee ? request : null;
}

export function ConfirmPage({ fragment, services = defaultServices }: { fragment: string; services?: Services }) {
  const request = parse(fragment);
  if (!request)
    return <article className="sheet message"><h1>This link can't be opened</h1><p>It's damaged or incomplete. Ask the person who sent it for the whole link.</p></article>;
  return <Confirming key={fragment} request={request} services={services} />;
}

type Loaded = { payments: Transfer[]; existing: Confirmation | null; since: number; until: number };

function Confirming({ request, services }: { request: Request; services: Services }) {
  const [data, setData] = useState<Loaded | "failed" | null>(null);
  const [signer, setSigner] = useState<Signer | null>(null);
  const [sending, setSending] = useState(false);
  const [fault, setFault] = useState("");

  const read = useCallback(async () => {
    const existing = await services.contract.confirmation(request.payer, request.payee);
    if (existing === "unknown") throw new Error("Couldn't read the contract");
    // A new confirmation replaces the old one, so it has to cover what that one did.
    const since = Math.min(request.since, existing?.since ?? Infinity);
    const until = Math.max(request.until, existing?.until ?? 0);
    const history = await services.history(request.payee, since);
    if (!history.complete) throw new Error("Couldn't read every payment");
    const payments = history.transfers.filter((t) => t.from === request.payer && t.to === request.payee && t.at >= since && t.at <= until && isTrusted("testnet", t.asset) && t.amount);
    setData({ payments: payments.sort((a, b) => a.at - b.at), existing, since, until });
  }, [request.payer, request.payee, request.since, request.until, services]);
  useEffect(() => { read().catch(() => setData("failed")); }, [read]);

  const run = async (action: () => Promise<void>) => {
    setFault("");
    setSending(true);
    try { await action(); } catch (error) { setFault(error instanceof Error ? error.message : "Something went wrong. You can try again."); } finally { setSending(false); }
  };

  if (!data) return <Loading />;
  if (data === "failed") return <article className="sheet message"><h1>Couldn't read these payments</h1><p>Stellar's servers didn't answer in full. Reload the page to try again.</p></article>;
  const { payments, existing, since, until } = data;
  if (!payments.length) return <article className="sheet message"><h1>There's nothing to confirm</h1><p>No USDC or EURC went from {shortAddress(request.payer)} to {shortAddress(request.payee)} in this period, so don't sign anything. Ask the sender about it.</p></article>;
  const covered = !!existing && existing.since <= request.since && existing.until >= request.until;

  return (
    <article className="sheet">
      <h1>Were these payments for work?</h1>
      <p className="lead">The person you paid is making an income statement. Your confirmation helps their landlord or visa officer trust it.</p>
      <dl className="facts">
        <div className="wide"><dt>You paid from (testnet)</dt><dd className="address">{request.payer}</dd></div>
        <div className="wide"><dt>To</dt><dd className="address">{request.payee}</dd></div>
      </dl>
      <div className="scroll" tabIndex={0} role="region" aria-label="Payments to confirm">
        <table>
          <thead><tr><th scope="col">Date (UTC)</th><th scope="col" className="number">Amount</th></tr></thead>
          <tbody>{payments.map((t) => <tr key={t.id}><td>{formatDay(t.at)}</td><td className="number">{formatAmount(t.amount!)} {t.asset.code}</td></tr>)}</tbody>
        </table>
      </div>
      <p>Confirming is public: anyone can see that your account confirmed payments to this person for {formatPeriod(since, until)}. It costs a small network fee, moves none of your money, and you can withdraw it later.</p>
      {fault && <p className="fault" role="alert">{fault}</p>}
      {covered && <p role="status" className="aside">You confirmed these payments on {formatDay(existing.confirmedAt)}.</p>}
      {!signer
        ? <button className="button" disabled={sending} onClick={() => run(async () => setSigner(await connect(services, request.payer)))}>{sending ? "Opening wallets…" : "Connect wallet"}</button>
        : covered
          ? <button className="button plain" disabled={sending} onClick={() => run(async () => { await send(services, () => services.contract.withdraw(signer, request.payee)); await read(); })}>{sending ? "Waiting for your wallet…" : "Withdraw confirmation"}</button>
          : <button className="button" disabled={sending} onClick={() => run(async () => { await send(services, () => services.contract.confirm(signer, request.payee, since, until)); await read(); })}>{sending ? "Waiting for your wallet…" : "Confirm these payments"}</button>}
    </article>
  );
}
