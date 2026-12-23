/**
 * Creates three income statements on Stellar's testnet, checks them the way the
 * website does, and fails if any result isn't the expected one.
 *
 *   npm run demo            print the links
 *   npm run demo -- --save  also use them as the website's samples
 */
import { writeFileSync } from "node:fs";
import { Asset } from "@stellar/stellar-sdk";
import { RESULT_TEXT, decodeStatement, encodeStatement, fingerprint, type Analysis, type CheckId, type Statement } from "@paidtrail/core";
import { HorizonReader, NETWORKS, PaidtrailContract, loadAnalysis } from "@paidtrail/stellar";
import { Account, USDC } from "./accounts.ts";

const SITE = process.env.SITE ?? "http://localhost:5173";
const contractId = NETWORKS.testnet.contract!;
const contract = new PaidtrailContract("testnet");
const reader = new HorizonReader("testnet");
const now = () => Math.floor(Date.now() / 1000);

type Case = { statement: Statement; transactions: Record<string, string> };

/** Lists everything the freelancer received from these payers, publishes it and has payers confirm. */
async function publish(name: string, freelancer: Account, payers: Account[], confirmedBy: Account[], transactions: Record<string, string>): Promise<Case> {
  const addresses = payers.map((payer) => payer.address);
  const received = (await reader.history(freelancer.address, now() - 86_400)).transfers.filter((t) => t.to === freelancer.address && addresses.includes(t.from));
  const times = received.map((t) => t.at);
  const statement: Statement = {
    v: 1, network: "testnet", contract: contractId, account: freelancer.address, name,
    from: Math.min(...times), to: Math.max(...times), payments: received.map((t) => t.id), issued: now(),
  };
  const [published, ...confirmations] = await Promise.all([
    contract.publish(freelancer.signer, await fingerprint(statement), now() + 89 * 86_400),
    ...confirmedBy.map((payer) => contract.confirm(payer.signer, freelancer.address, statement.from, statement.to)),
  ]);
  confirmations.forEach((hash, i) => { transactions[`payer ${i + 1} confirms`] = hash; });
  transactions["statement published"] = published;
  return { statement: decodeStatement(encodeStatement(statement), contractId), transactions };
}

async function honest(): Promise<Case> {
  const [freelancer, clientA, clientB] = await Promise.all([Account.open(USDC), Account.open(USDC), Account.open(USDC)]);
  const transactions: Record<string, string> = {};
  await Promise.all([
    (async () => {
      await clientA.buyUsdc("75");
      transactions["client A pays 40 USDC"] = await clientA.pay(freelancer, "40");
      transactions["client A pays 35 USDC"] = await clientA.pay(freelancer, "35");
    })(),
    (async () => {
      await clientB.buyUsdc("25");
      transactions["client B pays 25 USDC"] = await clientB.pay(freelancer, "25");
    })(),
  ]);
  return publish("Sample: honest", freelancer, [clientA, clientB], [clientA, clientB], transactions);
}

async function looped(): Promise<Case> {
  const [freelancer, middle, client] = await Promise.all([Account.open(USDC), Account.open(USDC), Account.open(USDC)]);
  const transactions: Record<string, string> = {};
  await freelancer.buyUsdc("50");
  transactions["freelancer sends 50 USDC to a middle account"] = await freelancer.pay(middle, "50");
  transactions["middle account sends 50 USDC to the client"] = await middle.pay(client, "50");
  transactions["client pays the freelancer 48 USDC"] = await client.pay(freelancer, "48");
  return publish("Sample: looped", freelancer, [client], [client], transactions);
}

async function lookalike(): Promise<Case> {
  const issuer = await Account.open();
  const fake = new Asset("USDC", issuer.address);
  const [freelancer, client] = await Promise.all([Account.open(fake), Account.open(fake)]);
  const transactions: Record<string, string> = {};
  transactions["someone issues their own token named USDC"] = await issuer.pay(client, "100", fake);
  transactions["client pays 100 of it"] = await client.pay(freelancer, "100", fake);
  return publish("Sample: lookalike token", freelancer, [client], [client], transactions);
}

function check(label: string, a: Analysis, expected: { result: Analysis["result"]; finding?: [CheckId, string]; confirmed?: number }): boolean {
  const found = !expected.finding || a.findings.some((f) => f.check === expected.finding![0] && f.level === expected.finding![1]);
  const ok = a.result === expected.result && found && (expected.confirmed === undefined || a.confirmedPayers === expected.confirmed);
  console.log(`\n${ok ? "PASS" : "FAIL"}  ${label}: ${RESULT_TEXT[a.result]} (${a.confirmedPayers} of ${a.payers.length} ${a.payers.length === 1 ? "payer" : "payers"} confirmed)`);
  for (const f of a.findings) if (!ok || !["ok", "note"].includes(f.level)) console.log(`      ${f.level}: ${f.message}`);
  if (!ok) console.log(`      Expected: ${JSON.stringify(expected)}`);
  return ok;
}

const link = (s: Statement) => `/s#${encodeStatement(s)}`;

console.log("Creating accounts and payments on Stellar's testnet. This takes about a minute.");
const cases = { honest: honest(), looped: looped(), lookalike: lookalike() };
const [a, b, c] = await Promise.all([cases.honest, cases.looped, cases.lookalike]);

const first = a.statement.payments[0]!;
const edited: Statement = { ...a.statement, payments: [first.slice(0, -1) + ((Number(first.at(-1)) + 1) % 10), ...a.statement.payments.slice(1)] };
const [honestResult, loopedResult, lookalikeResult, editedResult] = await Promise.all([a.statement, b.statement, c.statement, edited].map((s) => loadAnalysis(s, "statement")));

const passed = [
  check("Honest", honestResult!, { result: "clear", confirmed: 2 }),
  check("Looped", loopedResult!, { result: "warning", finding: ["one-step-loop", "warning"], confirmed: 1 }),
  check("Lookalike token", lookalikeResult!, { result: "problem", finding: ["token", "problem"] }),
  check("Honest, with one digit of the link changed", editedResult!, { result: "problem", finding: ["statement", "problem"] }),
];

console.log(`\nOpen these with the website running (npm run dev):`);
for (const [name, { statement }] of Object.entries({ honest: a, looped: b, lookalike: c })) console.log(`\n${name}\n${SITE}${link(statement)}`);

if (passed.includes(false)) process.exitCode = 1;
else if (process.argv.includes("--save")) {
  const samples = Object.fromEntries(Object.entries({ honest: a, looped: b, lookalike: c }).map(([name, { statement, transactions }]) => [name, { link: link(statement), transactions }]));
  writeFileSync(new URL("../app/src/samples.json", import.meta.url), JSON.stringify(samples, null, 2) + "\n");
  console.log("\nSaved as the website's samples.");
}
