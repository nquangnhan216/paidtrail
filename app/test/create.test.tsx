import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { decodeStatement, fingerprint, parseAmount, type Asset, type Confirmation, type History, type StatementRecord, type Transfer } from "@paidtrail/core";
import { NETWORKS } from "@paidtrail/stellar";
import { ConfirmPage } from "../src/pages/Confirm.tsx";
import { CreatePage } from "../src/pages/Create.tsx";
import type { Services } from "../src/services.ts";
import { AT, CLIENT, CLIENT2, ME, analysis } from "./setup.tsx";

afterEach(cleanup);
const USDC: Asset = { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" };
const FAKE: Asset = { code: "USDC", issuer: CLIENT2 };
const DAY = 86_400;
let next = 1;
const pay = (from: string, amount: string, asset = USDC, at = AT - DAY): Transfer => {
  const id = String(next++);
  return { id, opId: id, txHash: id, at, from, to: ME, asset, amount: parseAmount(amount), kind: "payment" };
};

function services(transfers: Transfer[], change: Partial<Services["wallet"]> = {}, confirmation: Confirmation | null = null) {
  let current = confirmation;
  const wallet = { connect: vi.fn(async () => ME), network: vi.fn(async (): Promise<string | null> => NETWORKS.testnet.passphrase), signTransaction: vi.fn(), ...change };
  const contract = {
    confirmation: vi.fn(async () => current),
    confirm: vi.fn(async (_s: unknown, _p: string, since: number, until: number) => { current = { since, until, confirmedAt: AT }; return "txhash"; }),
    withdraw: vi.fn(async () => { current = null; return "txhash"; }),
    publish: vi.fn(async () => "txhash"),
    cancel: vi.fn(async () => "txhash"),
    record: vi.fn(async (): Promise<StatementRecord | null> => null),
  };
  const history = vi.fn(async (account: string, since: number): Promise<History> => ({ account, transfers, complete: true, coveredFrom: since }));
  const load = vi.fn(async () => analysis("warning"));
  return { wallet, contract, history, load, now: () => AT } satisfies Services;
}
const body = () => document.body.textContent!;
const click = async (name: string | RegExp) => userEvent.click(await screen.findByRole("button", { name }));
const boxes = () => screen.findAllByRole("checkbox") as Promise<HTMLInputElement[]>;

async function toPreview(s: ReturnType<typeof services>) {
  render(<CreatePage services={s} />);
  await click("Connect wallet");
  for (const box of await boxes()) if (!box.disabled) await userEvent.click(box);
  await click("Check these payments");
  await screen.findByRole("heading", { name: "Warning signs found" });
}

test("lookalike payments are listed but can't be ticked", async () => {
  render(<CreatePage services={services([pay(CLIENT, "10"), pay(CLIENT, "999", FAKE)])} />);
  await click("Connect wallet");
  const [real, fake] = await boxes();
  expect([real!.disabled, fake!.disabled]).toEqual([false, true]);
  expect(body()).toContain("Not real USDC");
});

test("the result is shown before anything can be published", async () => {
  const s = services([pay(CLIENT, "10")]);
  render(<CreatePage services={s} />);
  await click("Connect wallet");
  expect(screen.queryByRole("button", { name: "Publish statement" })).toBeNull();
  await userEvent.click((await boxes())[0]!);
  await click("Check these payments");
  await screen.findByRole("heading", { name: "Warning signs found" });
  expect(s.load).toHaveBeenCalledWith(expect.objectContaining({ account: ME }), "preview");
  expect(s.contract.publish).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Publish statement" })).toBeTruthy();
});

test("changing the ticks after a check asks for a new check", async () => {
  const s = services([pay(CLIENT, "10"), pay(CLIENT, "20")]);
  await toPreview(s);
  await userEvent.click((await boxes())[0]!);
  expect(screen.queryByRole("button", { name: "Publish statement" })).toBeNull();
});

test("publishing gives a link that matches the published fingerprint, for 90 days", async () => {
  const listed = [pay(CLIENT, "10"), pay(CLIENT2, "20")];
  const s = services(listed);
  render(<CreatePage services={s} />);
  await click("Connect wallet");
  await userEvent.type(await screen.findByLabelText(/Your name/), "  Linh\u202E  Trần ");
  await click("Tick all");
  await click("Check these payments");
  await click("Publish statement");
  const link = ((await screen.findByLabelText("Statement link")) as HTMLInputElement).value;
  const [address, fragment] = link.split("#");
  expect(address).toBe(`${location.origin}/s`);
  const statement = decodeStatement(fragment!, NETWORKS.testnet.contract!);
  expect(statement).toMatchObject({ account: ME, name: "Linh Trần" });
  expect(new Set(statement.payments)).toEqual(new Set(listed.map((t) => t.id)));
  const [signer, hash, expires] = s.contract.publish.mock.calls[0] as unknown as [{ address: string }, string, number];
  expect([signer.address, hash]).toEqual([ME, await fingerprint(statement)]);
  expect(expires).toBeGreaterThan(AT + 89 * DAY);
  expect(expires).toBeLessThan(AT + 90 * DAY);

  await click("Cancel this statement");
  await waitFor(() => expect(body()).toContain("This statement is cancelled"));
  expect((s.contract.cancel.mock.calls[0] as unknown[])[1]).toBe(hash);
});

test("each payer gets a confirmation link covering their payments", async () => {
  const s = services([pay(CLIENT, "10", USDC, AT - 5 * DAY), pay(CLIENT, "20", USDC, AT - 2 * DAY), pay("C" + "B".repeat(55), "5")]);
  await toPreview(s);
  const links = screen.getAllByLabelText(/^Link for/) as HTMLInputElement[];
  expect(links.map((l) => l.value)).toEqual([`${location.origin}/confirm#${CLIENT}.${ME}.${AT - 5 * DAY}.${AT - 2 * DAY}`]);
  expect(body()).toContain("is a contract, so it can't confirm");
});

test("refusing in the wallet keeps the ticks and allows another try", async () => {
  const s = services([pay(CLIENT, "10")]);
  s.contract.publish.mockRejectedValueOnce(new Error("User declined access"));
  await toPreview(s);
  await click("Publish statement");
  expect((await screen.findByRole("alert")).textContent).toContain("You can try again");
  expect((await boxes())[0]!.checked).toBe(true);
  await click("Publish statement");
  await screen.findByLabelText("Statement link");
});

test("a wallet on another network is told to switch, and nothing is sent", async () => {
  const s = services([pay(CLIENT, "10")], { network: vi.fn(async () => NETWORKS.public.passphrase) });
  await toPreview(s);
  await click("Publish statement");
  expect((await screen.findByRole("alert")).textContent).toMatch(/Testnet/);
  expect(s.contract.publish).not.toHaveBeenCalled();
});

test("stops at 200 payments and at 20 payers", async () => {
  const many = services(Array.from({ length: 201 }, (_, i) => pay(CLIENT, "1", USDC, AT - 1000 - i)));
  const { unmount } = render(<CreatePage services={many} />);
  await click("Connect wallet");
  await click("Tick all");
  expect((await boxes()).filter((b) => b.checked)).toHaveLength(200);
  expect((await boxes()).at(-1)!.disabled).toBe(true);
  expect(body()).toContain("200 payments");
  unmount();

  const letters = [..."BCDEFGHIJKLMNOPQRSTUV"];
  render(<CreatePage services={services(letters.map((l) => pay("G" + l.repeat(55), "1")))} />);
  await click("Connect wallet");
  await click("Tick all");
  expect((await boxes()).filter((b) => b.checked)).toHaveLength(20);
  expect(body()).toContain("20 payers");
});

test("a smart wallet address is explained", async () => {
  render(<CreatePage services={services([], { connect: vi.fn(async () => "C" + "A".repeat(55)) })} />);
  await click("Connect wallet");
  expect((await screen.findByRole("alert")).textContent).toContain("starts with G");
});

const REQUEST = `${CLIENT}.${ME}.${AT - 5 * DAY}.${AT - 2 * DAY}`;
const asPayer = (address = CLIENT) => ({ connect: vi.fn(async () => address) });

test("a payer sees the payments, confirms once, and can withdraw", async () => {
  const s = services([pay(CLIENT, "10", USDC, AT - 5 * DAY), pay(CLIENT, "20", USDC, AT - 2 * DAY), pay(CLIENT, "7777", USDC, AT - DAY), pay(CLIENT2, "8888", USDC, AT - 3 * DAY)], asPayer());
  render(<ConfirmPage fragment={REQUEST} services={s} />);
  const table = await screen.findByRole("table");
  expect(within(table).getAllByRole("row")).toHaveLength(3);
  expect(body()).not.toMatch(/7,777|8,888/);
  expect(body()).toContain("anyone can see");
  await click("Connect wallet");
  await click("Confirm these payments");
  await waitFor(() => expect(body()).toContain("You confirmed"));
  expect(s.contract.confirm).toHaveBeenCalledWith(expect.objectContaining({ address: CLIENT }), ME, AT - 5 * DAY, AT - 2 * DAY);
  await click("Withdraw confirmation");
  await screen.findByRole("button", { name: "Confirm these payments" });
});

test("confirming again keeps what was confirmed before", async () => {
  const s = services([pay(CLIENT, "1", USDC, AT - 20 * DAY), pay(CLIENT, "10", USDC, AT - 5 * DAY), pay(CLIENT, "20", USDC, AT - 2 * DAY)], asPayer(), { since: AT - 20 * DAY, until: AT - 10 * DAY, confirmedAt: AT - 10 * DAY });
  render(<ConfirmPage fragment={REQUEST} services={s} />);
  expect(within(await screen.findByRole("table")).getAllByRole("row")).toHaveLength(4);
  await click("Connect wallet");
  await click("Confirm these payments");
  await waitFor(() => expect(s.contract.confirm).toHaveBeenCalledWith(expect.anything(), ME, AT - 20 * DAY, AT - 2 * DAY));
});

test("the wrong wallet is told which account is needed", async () => {
  const s = services([pay(CLIENT, "10", USDC, AT - 3 * DAY)], asPayer(CLIENT2));
  render(<ConfirmPage fragment={REQUEST} services={s} />);
  await click("Connect wallet");
  expect((await screen.findByRole("alert")).textContent).toContain("GBBB…BBBB");
  expect(screen.queryByRole("button", { name: "Confirm these payments" })).toBeNull();
});

test("a request with no real payments behind it can't be confirmed", async () => {
  render(<ConfirmPage fragment={REQUEST} services={services([pay(CLIENT, "10", FAKE, AT - 3 * DAY)], asPayer())} />);
  await screen.findByRole("heading", { name: "There's nothing to confirm" });
  expect(screen.queryByRole("button", { name: "Connect wallet" })).toBeNull();
});

test.each(["", "x.y.1.2", `${CLIENT}.${ME}.9.1`, `${CLIENT}.${CLIENT}.1.9`])("a damaged request %j is explained", async (fragment) => {
  render(<ConfirmPage fragment={fragment} services={services([])} />);
  expect(await screen.findByRole("heading", { name: "This link can't be opened" })).toBeTruthy();
});

test("a check that finishes after the ticks changed is thrown away", async () => {
  const s = services([pay(CLIENT, "10"), pay(CLIENT, "20")]);
  let finish!: (a: ReturnType<typeof analysis>) => void;
  s.load.mockImplementationOnce(() => new Promise((done) => { finish = done; }));
  render(<CreatePage services={s} />);
  await click("Connect wallet");
  await click("Tick all");
  await click("Check these payments");
  await userEvent.click((await boxes())[0]!);
  finish(analysis("clear"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Check these payments" }).hasAttribute("disabled")).toBe(false));
  expect(screen.queryByRole("button", { name: "Publish statement" })).toBeNull();
});

test("says that wallets are opening, because the list can take a few seconds", async () => {
  let open!: (address: string) => void;
  const s = services([pay(CLIENT, "10")], { connect: vi.fn(() => new Promise<string>((done) => { open = done; })) });
  render(<CreatePage services={s} />);
  await click("Connect wallet");
  expect((screen.getByRole("button", { name: "Opening wallets…" }) as HTMLButtonElement).disabled).toBe(true);
  open(ME);
  await screen.findByRole("button", { name: "Tick all" });
});

test("if publishing worked but the answer was lost, the link still appears", async () => {
  const s = services([pay(CLIENT, "10")]);
  s.contract.publish.mockRejectedValueOnce(new Error("Failed to fetch"));
  s.contract.record.mockResolvedValueOnce({ publishedAt: AT, expiresAt: AT + 80 * DAY, cancelled: false });
  await toPreview(s);
  await click("Publish statement");
  await screen.findByLabelText("Statement link");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a dropped connection isn't blamed on the wallet", async () => {
  const s = services([pay(CLIENT, "10")]);
  s.contract.publish.mockRejectedValueOnce(new Error("Connection closed"));
  await toPreview(s);
  await click("Publish statement");
  const alert = (await screen.findByRole("alert")).textContent!;
  expect(alert).not.toContain("refused");
  expect(alert).toContain("You can try again");
});
