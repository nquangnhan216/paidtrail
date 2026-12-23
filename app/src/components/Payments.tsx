import { formatAmount, shortAddress, type Analysis, type Network } from "@paidtrail/core";
import { formatDay, transactionUrl } from "../format.ts";

export function Payments({ analysis, network }: { analysis: Analysis; network: Network }) {
  if (!analysis.payments.length) return <p>None of the listed payments could be found.</p>;
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label="Payments">
      <table>
        <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Payer</th><th scope="col" className="number">Amount</th><th scope="col">Record</th></tr></thead>
        <tbody>
          {analysis.payments.map((p) => (
            <tr key={p.id} className={p.counted ? undefined : "not-counted"}>
              <td>{formatDay(p.at)}</td>
              <td className="address">{shortAddress(p.from)}</td>
              <td className="number">{p.amount === null ? "Not stated" : formatAmount(p.amount)} {p.asset.code}{!p.counted && <em>Not counted</em>}</td>
              <td><a href={transactionUrl(network, p.txHash)} target="_blank" rel="noreferrer">See on the ledger</a></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
