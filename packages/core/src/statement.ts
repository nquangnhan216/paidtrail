import { isTrusted } from "./amount.ts";
import type { History } from "./checks.ts";
import type { Network, Statement } from "./types.ts";

export const MAX_PAYMENTS = 200;
export const MAX_PAYERS = 20;
export const MAX_PERIOD = 366 * 86_400;
export const MAX_NAME = 80;

const KEYS = ["v", "network", "contract", "account", "from", "to", "payments", "name", "issued"] as const;

export class LinkError extends Error {
  readonly reason: "unreadable" | "wrong-contract" | "invalid";
  constructor(reason: LinkError["reason"], message: string) {
    super(message);
    this.name = "LinkError";
    this.reason = reason;
  }
}

/** Removes characters that are invisible or reorder text, so a name can't disguise itself. */
export function cleanName(text: string): string {
  const visible = text.normalize("NFC").replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu, "")
    // More than two accents on one letter could be drawn over other text.
    .replace(/(\p{M}{2})\p{M}+/gu, "$1");
  return [...visible.trim()].slice(0, MAX_NAME).join("").trim();
}

function compareIds(a: string, b: string): number {
  const [opA, indexA = "-1"] = a.split(":") as [string, string?];
  const [opB, indexB = "-1"] = b.split(":") as [string, string?];
  const difference = BigInt(opA) - BigInt(opB) || BigInt(indexA) - BigInt(indexB);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

/** The exact text that is fingerprinted: fixed key order, sorted payments. */
export function canonicalJson(s: Statement): string {
  return JSON.stringify({
    v: s.v,
    network: s.network,
    contract: s.contract,
    account: s.account,
    from: s.from,
    to: s.to,
    payments: [...s.payments].sort(compareIds),
    name: s.name || undefined,
    issued: s.issued,
  });
}

export async function fingerprint(s: Statement): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(s)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function encodeStatement(s: Statement): string {
  const bytes = new TextEncoder().encode(canonicalJson(s));
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function readJson(text: string): Record<string, unknown> {
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Reported below.
  }
  throw new LinkError("unreadable", "This link is damaged or incomplete.");
}

const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isPaymentId = (value: unknown) => typeof value === "string" && /^[1-9]\d{0,18}(:(0|[1-9]\d{0,3}))?$/.test(value);

function findFault(s: Record<string, unknown>): string | null {
  if (s.v !== 1) return "it uses an unknown version";
  if (Object.keys(s).some((key) => !(KEYS as readonly string[]).includes(key))) return "it has unexpected fields";
  // Nobody can publish on mainnet yet, so a mainnet link can only be a forgery.
  if (s.network !== "testnet") return "statements can only be published on testnet";
  if (typeof s.account !== "string" || !/^G[A-Z2-7]{55}$/.test(s.account)) return "the account isn't valid";
  if (!isTime(s.from) || !isTime(s.to) || !isTime(s.issued)) return "a date isn't valid";
  if (s.from > s.to || s.to - s.from > MAX_PERIOD) return "the period isn't valid";
  if (s.name !== undefined && (typeof s.name !== "string" || !s.name || s.name !== cleanName(s.name))) return "the name isn't valid";
  if (!Array.isArray(s.payments) || !s.payments.every(isPaymentId)) return "a payment isn't valid";
  if (s.payments.length < 1 || s.payments.length > MAX_PAYMENTS) return `it must list 1 to ${MAX_PAYMENTS} payments`;
  if (new Set(s.payments).size !== s.payments.length) return "it lists a payment twice";
  return null;
}

/** Reads a link. Throws LinkError rather than returning anything partial. */
export function decodeStatement(text: string, expectedContract: string): Statement {
  const value = readJson(text);
  if (typeof value.contract === "string" && value.contract !== expectedContract)
    throw new LinkError("wrong-contract", "This link points to a different contract, so it can't be trusted here.");
  const fault = value.contract === expectedContract ? findFault(value) : "it names no contract";
  if (fault) throw new LinkError("invalid", `This link isn't a valid statement: ${fault}.`);
  return value as Statement;
}

/** Payments that can count as income: USDC or EURC from someone else, in the period. Newest first, at most 200. */
export function choosePayments(history: History, network: Network, from: number, to: number): { ids: string[]; total: number } {
  const chosen = history.transfers
    .filter((t) => t.kind !== "claimable" && t.to === history.account && t.from !== history.account && !!t.amount && isTrusted(network, t.asset) && t.at >= from && t.at <= to)
    .sort((a, b) => b.at - a.at);
  return { ids: chosen.slice(0, MAX_PAYMENTS).map((t) => t.id), total: chosen.length };
}
