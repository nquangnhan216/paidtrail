import { useEffect, useState } from "react";

export function Loading({ what = "Reading payments from Stellar" }: { what?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 8_000); return () => clearTimeout(timer); }, []);
  return (
    <div className="sheet loading" role="status">
      <span className="loading-line" aria-hidden="true" />
      <p>{what}…</p>
      {slow && <p className="quiet">Still going. Accounts with thousands of payments can take a minute or two.</p>}
    </div>
  );
}
