import type { Level } from "@paidtrail/core";

const SHAPES: Record<Level, string> = {
  problem: "M7 7l10 10M17 7L7 17",
  warning: "M12 6v7.5M12 17.4v.2",
  unknown: "M9 9.2a3 3 0 1 1 4.4 2.7c-1 .5-1.4 1.1-1.4 2.2M12 17.4v.2",
  note: "M12 11v6.5M12 6.9v.2",
  ok: "M6.8 12.6l3.4 3.4 7-7.6",
};

/** A small sign for a level. The words beside it always say the same thing. */
export const Mark = ({ level }: { level: Level }) => (
  <svg className={`mark mark-${level}`} viewBox="0 0 24 24" aria-hidden="true">
    {level === "warning" ? <path className="mark-back" d="M12 1.6L23.4 21.8H.6z" /> : level === "problem" ? <path className="mark-back" d="M7.4 1h9.2L23 7.4v9.2L16.6 23H7.4L1 16.6V7.4z" /> : <circle className="mark-back" cx="12" cy="12" r="11" />}
    <path className="mark-line" d={level === "warning" ? "M12 8.6v6M12 18v.2" : SHAPES[level]} />
  </svg>
);
