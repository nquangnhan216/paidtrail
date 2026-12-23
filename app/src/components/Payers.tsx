import { formatTotals, shortAddress, type Analysis, type Finding, type Network } from "@paidtrail/core";
import { accountUrl } from "../format.ts";

const Address = ({ network, address }: { network: Network; address: string }) => (
  <a className="address" href={accountUrl(network, address)} title={address} target="_blank" rel="noreferrer">{shortAddress(address)}</a>
);

/** The money trail: a line from each payer, and a line running back where money returned. */
export function Payers({ analysis, network, account }: { analysis: Analysis; network: Network; account: string }) {
  const loopsOf = (payer: string) => analysis.findings.filter((f): f is Finding =>
    f.payer === payer && (f.check === "direct-loop" || f.check === "one-step-loop") && f.transferIds.length + (f.via ? 1 : 0) > 0);
  if (!analysis.payers.length) return <p>No payment in this statement counts as income, so there is no trail to show.</p>;
  return (
    <ol className="trail">
      {analysis.payers.map((p) => (
        <li key={p.address} className="trail-row">
          <div className="node">
            <Address network={network} address={p.address} />
            <span className={p.confirmed ? "tag tag-yes" : "tag"}>{p.confirmed ? "Confirmed" : "Not confirmed"}</span>
          </div>
          <div className="wire"><span>{formatTotals(p.totals)}</span></div>
          <div className="node node-end">
            <Address network={network} address={account} />
            <span className="tag">Freelancer</span>
          </div>
          {loopsOf(p.address).map((f, i) => (
            <div key={i} className={`back back-${f.level}`} data-testid="loop">
              <span>{f.via ? <>Money back through <Address network={network} address={f.via} /></> : "Money sent back"}</span>
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}
