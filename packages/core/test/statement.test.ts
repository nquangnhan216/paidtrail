import { describe, expect, test } from "vitest";
import { LinkError, canonicalJson, decodeStatement, encodeStatement, fingerprint, type Statement } from "../src/index.ts";

const s: Statement = {
  v: 1, network: "testnet", contract: "C" + "A".repeat(55), account: "G" + "A".repeat(55),
  from: 1_790_000_000, to: 1_795_000_000, payments: ["3", "20", "20:1"], name: "Linh Trần", issued: 1_795_000_100,
};

/** Encodes anything, so tests can build links the app would never make. */
const raw = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const reason = (text: string) => {
  try { decodeStatement(text, s.contract); return "accepted"; } catch (e) { return e instanceof LinkError ? e.reason : String(e); }
};

describe("fingerprint", () => {
  test("has one fixed text form", () => {
    expect(canonicalJson({ ...s, payments: ["20:1", "20", "3"] })).toBe(
      `{"v":1,"network":"testnet","contract":"${s.contract}","account":"${s.account}","from":1790000000,"to":1795000000,"payments":["3","20","20:1"],"name":"Linh Trần","issued":1795000100}`,
    );
    expect(canonicalJson({ ...s, name: "" })).not.toContain("name");
  });

  test("sorts IDs too large for ordinary numbers correctly", () => {
    const text = canonicalJson({ ...s, payments: ["284115505426079746", "284115505426079745:10", "284115505426079745:9"] });
    expect(text).toContain(`["284115505426079745:9","284115505426079745:10","284115505426079746"]`);
  });

  test("ignores payment order but notices every other change", async () => {
    const base = await fingerprint(s);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(await fingerprint({ ...s, payments: ["20:1", "3", "20"] })).toBe(base);
    const changes: Partial<Statement>[] = [
      { to: s.to + 1 }, { from: s.from + 1 }, { payments: ["3", "20"] }, { name: "Linh" }, { issued: 1 },
      { network: "public" }, { account: "G" + "B".repeat(55) }, { contract: "C" + "B".repeat(55) },
    ];
    for (const change of changes) expect(await fingerprint({ ...s, ...change })).not.toBe(base);
  });
});

describe("links", () => {
  test("round-trip, including accents", () => {
    expect(decodeStatement(encodeStatement(s), s.contract)).toEqual(s);
    const { name: _, ...unnamed } = s;
    expect(decodeStatement(encodeStatement(unnamed), s.contract)).toEqual(unnamed);
    expect(encodeStatement(s)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  test("refuse unreadable text", () => {
    for (const text of ["", "%%%", "hello", raw("text"), raw(null), raw([1])]) expect(reason(text)).toBe("unreadable");
  });

  test("refuse another contract", () => {
    expect(reason(raw({ ...s, contract: "C" + "B".repeat(55) }))).toBe("wrong-contract");
  });

  test.each<[string, object]>([
    ["a payment listed twice", { payments: ["3", "3"] }],
    ["no payments", { payments: [] }],
    ["201 payments", { payments: Array.from({ length: 201 }, (_, i) => String(i + 1)) }],
    ["a malformed payment ID", { payments: ["3x"] }],
    ["the same ID written differently", { payments: ["3", "03"] }],
    ["a payment ID that is a number", { payments: [3] }],
    ["a period that ends before it starts", { from: s.to + 1 }],
    ["a period over 366 days", { from: s.to - 366 * 86400 - 1 }],
    ["a fractional time", { to: s.to + 0.5 }],
    ["a bad account", { account: "GABC" }],
    ["an unknown network", { network: "futurenet" }],
    ["mainnet, where nobody can publish yet", { network: "public" }],
    ["an extra field", { verified: true }],
    ["another version", { v: 2 }],
    ["a name with hidden direction characters", { name: "\u202Eevil" }],
    ["a name over 80 characters", { name: "x".repeat(81) }],
    ["a missing issue time", { issued: undefined }],
  ])("refuse %s", (_, change) => {
    expect(reason(raw({ ...s, ...change }))).toBe("invalid");
  });

  test("accept the limits themselves", () => {
    expect(reason(raw({ ...s, payments: Array.from({ length: 200 }, (_, i) => String(i + 1)) }))).toBe("accepted");
    expect(reason(raw({ ...s, from: s.to - 366 * 86400 }))).toBe("accepted");
  });
});
