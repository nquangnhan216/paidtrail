import { useEffect, useState } from "react";
import type { Analysis, Statement } from "@paidtrail/core";

export type Load = (statement: Statement, mode: "statement" | "preview") => Promise<Analysis>;
export type State = { status: "loading" } | { status: "failed" } | { status: "done"; analysis: Analysis };

export function useAnalysis(statement: Statement, mode: "statement" | "preview", load: Load): State {
  const [state, setState] = useState<State>({ status: "loading" });
  const key = JSON.stringify(statement) + mode;
  useEffect(() => {
    let current = true;
    setState({ status: "loading" });
    load(statement, mode).then(
      (analysis) => { if (current) setState({ status: "done", analysis }); },
      () => { if (current) setState({ status: "failed" }); },
    );
    return () => { current = false; };
    // `key` stands for the statement and the mode.
  }, [key, load]);
  return state;
}
