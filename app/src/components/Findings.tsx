import { shortAddress, type Analysis, type CheckId, type Level, type Network } from "@paidtrail/core";
import { accountUrl } from "../format.ts";
import { Mark } from "./Mark.tsx";

const QUESTIONS: Record<CheckId, string> = {
  statement: "Did the freelancer publish this statement?",
  payments: "Did these payments happen?",
  token: "Is it real USDC or EURC?",
  "direct-loop": "Did money go back to a payer?",
  "one-step-loop": "Did money go round through another account?",
  origin: "Did the freelancer create a payer's account?",
  confirmation: "Did the payers confirm?",
  "left-out": "Was anything left out?",
};
const WORDS: Record<Level, string> = { problem: "Problem", warning: "Warning", unknown: "Not checked", note: "Note", ok: "Nothing found" };
const GOOD_WORDS: Partial<Record<CheckId, string>> = { statement: "Yes", payments: "Yes", token: "Yes", confirmation: "Yes", "direct-loop": "No", "one-step-loop": "No", origin: "No", "left-out": "No" };

export function Findings({ analysis, network }: { analysis: Analysis; network: Network }) {
  const checks = (Object.keys(QUESTIONS) as CheckId[]).map((check) => [check, analysis.findings.filter((f) => f.check === check)] as const).filter(([, f]) => f.length);
  return (
    <dl className="checks">
      {checks.map(([check, findings]) => (
        <div key={check} className="check">
          <dt>{QUESTIONS[check]}</dt>
          <dd>{findings.map((f, i) => (
            <div key={i} className={`finding finding-${f.level}`}>
              <Mark level={f.level} />
              <span>
                <strong>{f.level === "ok" ? GOOD_WORDS[check] : WORDS[f.level]}.</strong>{" "}
                {f.message}
                {f.payer && <> Payer: <a href={accountUrl(network, f.payer)} target="_blank" rel="noreferrer">{shortAddress(f.payer)}</a>.</>}
              </span>
            </div>
          ))}</dd>
        </div>
      ))}
    </dl>
  );
}
