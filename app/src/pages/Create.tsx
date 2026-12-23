import { useMemo, useRef, useState } from "react";
import {
  MAX_PAYERS, MAX_PAYMENTS, cleanName, encodeStatement, fingerprint, formatAmount, isTrusted, shortAddress,
  type Analysis, type Statement, type Transfer,
} from "@paidtrail/core";
import { NETWORKS, type Signer } from "@paidtrail/stellar";
import { CopyLink } from "../components/CopyLink.tsx";
import { Loading } from "../components/Loading.tsx";
import { Report } from "../components/Report.tsx";
import { formatDay, formatTime } from "../format.ts";
import { connect, defaultServices, send, type Services } from "../services.ts";

const DAY = 86_400;
/** Just under the contract's 90 days, in case this computer's clock is a little fast. */
const VALID_FOR = 90 * DAY - 3_600;
const isoDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);
const startOf = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;
const message = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. You can try again.");

type Draft = { statement: Statement; analysis: Analysis; payments: Transfer[] };

export function CreatePage({ services = defaultServices }: { services?: Services }) {
  const [signer, setSigner] = useState<Signer | null>(null);
  const [received, setReceived] = useState<Transfer[] | null>(null);
  const [complete, setComplete] = useState(true);
  const [fault, setFault] = useState("");
  const [opening, setOpening] = useState(false);
  const [loading, setLoading] = useState(false);

  const start = async () => {
    setFault("");
    setOpening(true);
    try {
      const connected = await connect(services);
      setLoading(true);
      const history = await services.history(connected.address, services.now() - 366 * DAY);
      setReceived(history.transfers.filter((t) => t.to === connected.address && t.from !== connected.address && t.amount && t.asset.issuer).sort((a, b) => b.at - a.at));
      setComplete(history.complete);
      setSigner(connected);
    } catch (error) {
      setFault(message(error));
    } finally {
      setOpening(false);
      setLoading(false);
    }
  };

  if (loading) return <Loading />;
  if (signer && received) return <Chooser services={services} signer={signer} received={received} complete={complete} />;
  return (
    <article className="sheet">
      <h1>Create a statement</h1>
      <p className="lead">Connect the wallet you were paid in. You choose which payments are income, see what a reader would see, and only then publish.</p>
      <p>This version works on Stellar's testnet, so set your wallet to Testnet first. Connecting shares your account address with this page and nothing else.</p>
      {fault && <p className="fault" role="alert">{fault}</p>}
      <button className="button" disabled={opening} onClick={start}>{opening ? "Opening wallets…" : "Connect wallet"}</button>
    </article>
  );
}

function Chooser({ services, signer, received, complete }: { services: Services; signer: Signer; received: Transfer[]; complete: boolean }) {
  const now = services.now();
  const [from, setFrom] = useState(isoDay(now - 365 * DAY));
  const [to, setTo] = useState(isoDay(now));
  const [name, setName] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState("");

  const period = { from: startOf(from), to: Math.min(startOf(to) + DAY - 1, now) };
  const periodFault = Number.isNaN(period.from) || Number.isNaN(period.to) || period.from > period.to ? "Choose a start date that comes before the end date."
    : period.to - period.from > 366 * DAY ? "A statement can cover at most 12 months." : "";
  const shown = periodFault ? [] : received.filter((t) => t.at >= period.from && t.at <= period.to);
  const real = (t: Transfer) => isTrusted("testnet", t.asset);
  const chosen = shown.filter((t) => ticked.has(t.id));
  const payers = new Set(chosen.map((t) => t.from));
  const full = (t: Transfer) => chosen.length >= MAX_PAYMENTS || (payers.size >= MAX_PAYERS && !payers.has(t.from));

  /** Anything already checked no longer matches once a choice changes. */
  const version = useRef(0);
  const change = (apply: () => void) => { version.current++; apply(); setDraft(null); setFault(""); };
  const toggle = (t: Transfer) => change(() => { const next = new Set(ticked); if (!next.delete(t.id)) next.add(t.id); setTicked(next); });
  const tickAll = () => change(() => {
    const next = new Set<string>();
    const from = new Set<string>();
    for (const t of shown) {
      if (!real(t) || next.size >= MAX_PAYMENTS || (from.size >= MAX_PAYERS && !from.has(t.from))) continue;
      next.add(t.id);
      from.add(t.from);
    }
    setTicked(next);
  });

  const check = async () => {
    setBusy(true);
    setFault("");
    const checked = version.current;
    const tidy = cleanName(name);
    const statement: Statement = {
      v: 1, network: "testnet", contract: NETWORKS.testnet.contract!, account: signer.address, ...period,
      payments: chosen.map((t) => t.id), ...(tidy && { name: tidy }), issued: services.now(),
    };
    try {
      const analysis = await services.load(statement, "preview");
      if (version.current === checked) setDraft({ statement, analysis, payments: chosen });
    } catch {
      setFault("Stellar's servers didn't answer. You can try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <article className="sheet">
        <h1>Choose your income</h1>
        <p>Payments received by <span className="address">{signer.address}</span></p>
        <div className="form">
          <label htmlFor="name">Your name (optional, readers will see it marked as not verified)</label>
          <input id="name" value={name} maxLength={200} autoComplete="name" onChange={(e) => change(() => setName(e.target.value))} />
          <div className="pair">
            <div><label htmlFor="from">First day (UTC)</label><input id="from" type="date" value={from} max={to} onChange={(e) => change(() => setFrom(e.target.value))} /></div>
            <div><label htmlFor="to">Last day (UTC)</label><input id="to" type="date" value={to} max={isoDay(now)} onChange={(e) => change(() => setTo(e.target.value))} /></div>
          </div>
          {periodFault && <p className="fault" role="alert">{periodFault}</p>}
        </div>
        {!complete && <p className="aside">Some of your older payments couldn't be read, so they may be missing from this list.</p>}
        {shown.length ? (
          <section>
            <div className="bar"><h2>Payments received</h2><button type="button" className="button plain" onClick={tickAll}>Tick all</button></div>
            <div className="scroll" tabIndex={0} role="region" aria-label="Payments received">
              <table>
                <thead><tr><th scope="col">Income</th><th scope="col">Date (UTC)</th><th scope="col">From</th><th scope="col" className="number">Amount</th></tr></thead>
                <tbody>
                  {shown.map((t) => (
                    <tr key={t.id} className={real(t) ? undefined : "not-counted"}>
                      <td><input type="checkbox" aria-label={`${formatAmount(t.amount!)} ${t.asset.code} on ${formatDay(t.at)}`} checked={ticked.has(t.id)} disabled={!real(t) || (!ticked.has(t.id) && full(t))} onChange={() => toggle(t)} /></td>
                      <td>{formatDay(t.at)}</td>
                      <td className="address">{shortAddress(t.from)}</td>
                      <td className="number">{formatAmount(t.amount!)} {t.asset.code}{!real(t) && <em>{["USDC", "EURC"].includes(t.asset.code) ? `Not real ${t.asset.code}` : "Not USDC or EURC"}</em>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(chosen.length >= MAX_PAYMENTS || payers.size >= MAX_PAYERS) && <p className="aside">A statement holds at most {MAX_PAYMENTS} payments from {MAX_PAYERS} payers. Choose a shorter period to split your income across several statements.</p>}
          </section>
        ) : !periodFault && <p>No payments in USDC, EURC or other tokens arrived in this period. Try other dates.</p>}
        {fault && <p className="fault" role="alert">{fault}</p>}
        <button className="button" disabled={!chosen.length || busy || !!periodFault} onClick={check}>{busy ? "Checking…" : "Check these payments"}</button>
      </article>
      {draft && <Publish key={encodeStatement(draft.statement)} services={services} signer={signer} draft={draft} />}
    </>
  );
}

function Publish({ services, signer, draft }: { services: Services; signer: Signer; draft: Draft }) {
  const { statement, analysis, payments } = draft;
  const [stage, setStage] = useState<"ready" | "sending" | "published" | "cancelled">("ready");
  const [expires, setExpires] = useState(0);
  const [fault, setFault] = useState("");

  const run = async (action: (hash: string) => Promise<string>, done: "published" | "cancelled") => {
    const before = stage;
    setStage("sending");
    setFault("");
    try {
      const hash = await fingerprint(statement);
      await send(services, () => action(hash));
      setStage(done);
    } catch (error) {
      setFault(message(error));
      setStage(before);
    }
  };
  const publish = () => {
    const until = services.now() + VALID_FOR;
    setExpires(until);
    return run(async (hash) => {
      try {
        return await services.contract.publish(signer, hash, until);
      } catch (error) {
        // The transaction may have gone through even though the answer was lost.
        const record = await services.contract.record(signer.address, hash);
        if (!record || record === "unknown" || record.cancelled) throw error;
        setExpires(record.expiresAt);
        return hash;
      }
    }, "published");
  };

  const requests = useMemo(() => {
    const groups = new Map<string, number[]>();
    for (const t of payments) groups.set(t.from, [...(groups.get(t.from) ?? []), t.at]);
    return [...groups].map(([payer, times]) => ({ payer, link: `${location.origin}/confirm#${payer}.${signer.address}.${Math.min(...times)}.${Math.max(...times)}` }));
  }, [payments, signer.address]);

  return (
    <>
      <section className="step">
        <h2>Ask your payers to confirm</h2>
        <p>Send each payer their link. They connect the account they paid from and confirm once. They can do this before or after you publish.</p>
        {requests.map(({ payer, link }) => payer.startsWith("C")
          ? <p key={payer}><span className="address">{shortAddress(payer)}</span> is a contract, so it can't confirm. Readers will see this payer as not confirmed.</p>
          : <CopyLink key={payer} label={`Link for ${shortAddress(payer)}`} link={link} />)}
      </section>
      <section className="step">
        <h2>Publish</h2>
        {stage === "cancelled" ? <p role="status">This statement is cancelled. Anyone who opens its link will see that.</p>
          : stage === "published" ? (
            <>
              <p role="status">Published. Send this link to whoever asked for proof of income. It works until {formatTime(expires)}.</p>
              <CopyLink label="Statement link" link={`${location.origin}/s#${encodeStatement(statement)}`} />
              <button className="button plain" onClick={() => run((hash) => services.contract.cancel(signer, hash), "cancelled")}>Cancel this statement</button>
            </>
          ) : (
            <>
              <p>The preview below is what readers will see. Publishing puts a fingerprint of the statement on Stellar. Your name and the list of payments travel only in the link.</p>
              <button className="button" disabled={stage === "sending"} onClick={publish}>{stage === "sending" ? "Waiting for your wallet…" : "Publish statement"}</button>
            </>
          )}
        {fault && <p className="fault" role="alert">{fault}</p>}
      </section>
      <Report analysis={analysis} {...statement}><p className="aside">Preview. Nobody else can see this until you publish it and share the link.</p></Report>
    </>
  );
}
