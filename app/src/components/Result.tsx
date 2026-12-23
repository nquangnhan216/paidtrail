import { RESULT_TEXT, type Analysis } from "@paidtrail/core";
import { Mark } from "./Mark.tsx";

const MEANING: Record<Analysis["result"], string> = {
  problem: "Something in this statement is wrong. Don't rely on it.",
  warning: "Some of the money may have come from the freelancer. Ask about it before you rely on this.",
  incomplete: "Some checks couldn't be finished, so don't treat this as a pass. Ask about the parts marked “Not checked” below.",
  clear: "Every check ran and none of them found a sign of faked income. That isn't proof: read what these checks can't see.",
};

export function Result({ analysis }: { analysis: Analysis }) {
  const { result, confirmedPayers, payers } = analysis;
  return (
    <div className={`result result-${result}`}>
      <Mark level={result === "clear" ? "ok" : result === "incomplete" ? "unknown" : result} />
      <div className="result-words">
        <h1>{RESULT_TEXT[result]}</h1>
        <p className="result-count">{confirmedPayers} of {payers.length} {payers.length === 1 ? "payer" : "payers"} confirmed</p>
      </div>
      <p className="result-meaning">{MEANING[result]}</p>
    </div>
  );
}
