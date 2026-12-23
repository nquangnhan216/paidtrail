import { useId, useState } from "react";

export function CopyLink({ label, link }: { label: string; link: string }) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true), () => (document.getElementById(id) as HTMLInputElement | null)?.select());
  return (
    <div className="copy">
      <label htmlFor={id}>{label}</label>
      <div><input id={id} readOnly value={link} onFocus={(e) => e.target.select()} /><button type="button" className="button plain" onClick={copy}>{copied ? "Copied" : "Copy"}</button></div>
    </div>
  );
}
