import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { CheckPage } from "../src/pages/Check.tsx";
import { ME, analysis } from "./setup.tsx";

afterEach(cleanup);

test("refuses something that isn't an account before asking Stellar", async () => {
  const run = vi.fn();
  render(<CheckPage fragment="" run={run} />);
  await userEvent.type(screen.getByLabelText("Stellar account"), "hello");
  await userEvent.click(screen.getByRole("button", { name: "Check account" }));
  expect(screen.getByRole("alert").textContent).toContain("56");
  expect(run).not.toHaveBeenCalled();
});

test("shows a result, and says when only the newest 200 payments were used", async () => {
  const run = vi.fn(async () => ({ analysis: analysis("clear"), from: 1_790_000_000, to: 1_795_000_000, total: 350 }));
  render(<CheckPage fragment={`public.${ME}`} run={run} />);
  await screen.findByRole("heading", { level: 1, name: "No warning signs found" });
  expect(run).toHaveBeenCalledWith("public", ME);
  expect(document.body.textContent).toContain("newest 200 of 350");
  expect(document.body.textContent).toContain("Nobody published this");
});

test.each<["empty" | "unreadable", string]>([["empty", "No USDC or EURC"], ["unreadable", "Couldn't read"]])("%s accounts are explained", async (value, words) => {
  render(<CheckPage fragment={`testnet.${ME}`} run={async () => value} />);
  expect((await screen.findByRole("heading", { level: 1 })).textContent).toContain(words);
});
