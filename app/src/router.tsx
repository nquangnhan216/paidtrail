import { useEffect, useState, type ReactNode } from "react";
import { ConfirmPage } from "./pages/Confirm.tsx";
import { CreatePage } from "./pages/Create.tsx";
import { CheckPage } from "./pages/Check.tsx";
import { Home } from "./pages/Home.tsx";
import { StatementPage } from "./pages/Statement.tsx";

const TITLES: Record<string, string> = { "/": "Paidtrail", "/s": "Income statement", "/check": "Check an account", "/create": "Create a statement", "/confirm": "Confirm payments" };

function page(path: string, fragment: string): ReactNode {
  switch (path) {
    case "/": return <Home />;
    case "/s": return <StatementPage fragment={fragment} />;
    case "/create": return <CreatePage />;
    case "/confirm": return <ConfirmPage fragment={fragment} />;
    case "/check": return <CheckPage fragment={fragment} />;
    default: return <article className="sheet message"><h1>There's no page here</h1><p><a href="/">Go to the start page</a></p></article>;
  }
}

export function Router() {
  const [fragment, setFragment] = useState(location.hash.slice(1));
  useEffect(() => {
    const update = () => setFragment(location.hash.slice(1));
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  const path = location.pathname.replace(/(.)\/$/, "$1");
  useEffect(() => { document.title = TITLES[path] && path !== "/" ? `${TITLES[path]} | Paidtrail` : "Paidtrail"; }, [path]);
  return (
    <>
      <nav className="top no-print"><a className="brand" href="/">Paidtrail</a><a href="/create">Create</a><a href="/check">Check</a></nav>
      <main>{page(path, fragment)}</main>
    </>
  );
}
