import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CANNOT_SEE, encodeStatement, type Analysis } from "@paidtrail/core";
import { StatementPage } from "../src/pages/Statement.tsx";
import { MIDDLE, CLIENT, analysis, statement } from "./setup.tsx";

afterEach(cleanup);
const open = (result: Analysis, fragment = encodeStatement(statement)) => render(<StatementPage fragment={fragment} load={async () => result} />);
const text = () => document.body.textContent!;

test.each<[Analysis["result"], string]>([
  ["problem", "Problem found"], ["warning", "Warning signs found"], ["incomplete", "Not fully checked"], ["clear", "No warning signs found"],
])("%s shows its exact words with the confirmed count beside them", async (result, words) => {
  open(analysis(result));
  const heading = await screen.findByRole("heading", { level: 1, name: words });
  expect(heading.parentElement!.textContent).toContain("1 of 2 payers confirmed");
});

test("the name is always marked as not verified", async () => {
  open(analysis("clear"));
  await screen.findByRole("heading", { level: 1 });
  expect(text()).toContain("Name (not verified)");
  expect(text().split("Linh Trần")).toHaveLength(2);
  expect(screen.getByText("Linh Trần").previousElementSibling!.textContent).toBe("Name (not verified)");
});

test("markup in a name is shown as text", async () => {
  open(analysis("clear"), encodeStatement({ ...statement, name: "<img src=x onerror=alert(1)>" }));
  expect(await screen.findByText("<img src=x onerror=alert(1)>")).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
});

test("a broken link explains itself and shows no statement", async () => {
  const load = vi.fn();
  render(<StatementPage fragment={encodeStatement(statement).slice(0, -9)} load={load} />);
  expect(await screen.findByRole("heading", { level: 1, name: "This link can't be opened" })).toBeTruthy();
  expect(text()).not.toMatch(/USDC|payers confirmed/);
  expect(load).not.toHaveBeenCalled();
});

test("always lists what can't be seen, the time of the check and the web address reminder", async () => {
  open(analysis("clear"));
  await screen.findByRole("heading", { level: 1 });
  for (const limit of CANNOT_SEE) expect(text()).toContain(limit);
  expect(text()).toContain("24 December 2026, 10:30 UTC");
  expect(text()).toContain("Check the web address");
});

test("totals, payers and payments are shown, with links to the ledger", async () => {
  open(analysis("clear"));
  await screen.findByRole("heading", { level: 1 });
  expect(text()).toContain("December 2026");
  expect(text()).toContain("1,500.00 USDC");
  expect(screen.getAllByRole("link", { name: /ledger/i }).map((a) => a.getAttribute("href"))).toContain("https://stellar.expert/explorer/testnet/tx/hash11");
});

test("a loop is drawn on the trail, naming the middle account", async () => {
  open(analysis("warning", [{ check: "one-step-loop", level: "warning", message: "Round trip.", payer: CLIENT, via: MIDDLE, transferIds: [] }]));
  await screen.findByRole("heading", { level: 1 });
  expect(screen.getByTestId("loop").textContent).toContain("GDDD…DDDD");
});

test("a failure to load is not a result", async () => {
  render(<StatementPage fragment={encodeStatement(statement)} load={async () => { throw new Error("boom"); }} />);
  expect(await screen.findByRole("heading", { level: 1, name: "Couldn't check this statement" })).toBeTruthy();
  expect(text()).not.toMatch(/warning signs found/i);
});

test("while loading, it says so and shows no result", async () => {
  let finish!: (a: Analysis) => void;
  render(<StatementPage fragment={encodeStatement(statement)} load={() => new Promise((done) => { finish = done; })} />);
  expect(screen.getByRole("status").textContent).toContain("Reading");
  expect(text()).not.toMatch(/signs found/i);
  finish(analysis("clear"));
  await waitFor(() => expect(text()).toContain("No warning signs found"));
});

test("a single payer isn't described as several", async () => {
  const one = analysis("clear");
  open({ ...one, payers: one.payers.slice(0, 1) });
  await screen.findByRole("heading", { level: 1 });
  expect(text()).toContain("1 of 1 payer confirmed");
});
