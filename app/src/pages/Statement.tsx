import { useMemo } from "react";
import { LinkError, decodeStatement, type Statement } from "@paidtrail/core";
import { NETWORKS, loadAnalysis } from "@paidtrail/stellar";
import { Loading } from "../components/Loading.tsx";
import { Report } from "../components/Report.tsx";
import { useAnalysis, type Load } from "../useAnalysis.ts";

const read = (fragment: string): Statement | string => {
  try {
    return decodeStatement(fragment, NETWORKS.testnet.contract!);
  } catch (error) {
    return error instanceof LinkError ? error.message : "This link is damaged or incomplete.";
  }
};

export function StatementPage({ fragment, load = loadAnalysis }: { fragment: string; load?: Load }) {
  const statement = useMemo(() => read(fragment), [fragment]);
  if (typeof statement === "string")
    return (
      <article className="sheet message">
        <h1>This link can't be opened</h1>
        <p>{statement}</p>
        <p>Ask the person who sent it for the whole link. Email and chat apps sometimes cut long links short.</p>
      </article>
    );
  return <Checked statement={statement} load={load} />;
}

function Checked({ statement, load }: { statement: Statement; load: Load }) {
  const state = useAnalysis(statement, "statement", load);
  if (state.status === "loading") return <Loading />;
  if (state.status === "failed")
    return (
      <article className="sheet message">
        <h1>Couldn't check this statement</h1>
        <p>Stellar's servers didn't answer. Reload the page to try again. Until then, treat the statement as unchecked.</p>
      </article>
    );
  return (
    <>
      <Report analysis={state.analysis} {...statement} />
      <button className="button plain no-print" onClick={() => print()}>Print or save as PDF</button>
    </>
  );
}
