import type { ReactNode } from "react";
import { CANNOT_SEE, type Analysis, type Network } from "@paidtrail/core";
import { formatMonth, formatPeriod, formatTime, totalsText } from "../format.ts";
import { Findings } from "./Findings.tsx";
import { Payers } from "./Payers.tsx";
import { Payments } from "./Payments.tsx";
import { Result } from "./Result.tsx";

type Props = { analysis: Analysis; network: Network; account: string; from: number; to: number; name?: string; children?: ReactNode };

/** A full result: used for statements, previews and the account checker. */
export function Report({ analysis, network, account, from, to, name, children }: Props) {
  return (
    <article className="sheet">
      <Result analysis={analysis} />
      {children}
      <dl className="facts">
        {name && <div><dt>Name (not verified)</dt><dd>{name}</dd></div>}
        <div><dt>Period</dt><dd>{formatPeriod(from, to)}</dd></div>
        <div className="wide"><dt>Stellar account{network === "testnet" && " (testnet, not real money)"}</dt><dd className="address">{account}</dd></div>
      </dl>
      <section><h2>Money trail</h2><Payers analysis={analysis} network={network} account={account} /></section>
      <section>
        <h2>Income by month</h2>
        {analysis.months.length
          ? <table className="months"><tbody>{analysis.months.map((m) => <tr key={m.month}><th scope="row">{formatMonth(m.month)}</th><td className="number">{totalsText(m.totals)}</td></tr>)}</tbody></table>
          : <p>Nothing here counts as income.</p>}
      </section>
      <section><h2>What was checked</h2><Findings analysis={analysis} network={network} /></section>
      <section><h2>What these checks can't see</h2><ul className="limits">{CANNOT_SEE.map((limit) => <li key={limit}>{limit}</li>)}</ul></section>
      <section><h2>Payments</h2><Payments analysis={analysis} network={network} /></section>
      <footer className="sheet-foot">
        <p>Checked {formatTime(analysis.checkedAt)}. Your browser read all of this from Stellar just now.</p>
        <p>Check the web address in your browser. Anyone can build a page that looks like this one, so rely only on the address given in Paidtrail's public code repository.</p>
      </footer>
    </article>
  );
}
