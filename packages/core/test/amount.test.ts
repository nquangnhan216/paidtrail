import { describe, expect, test } from "vitest";
import { TRUSTED, cleanName, formatAmount, isTrusted, parseAmount, sameAsset } from "../src/index.ts";

const MAINNET_USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const TESTNET_USDC = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const MAINNET_EURC = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const TESTNET_EURC = "GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO";

describe("amounts", () => {
  test("parses to whole units of the seventh decimal", () => {
    expect(parseAmount("20.2300000")).toBe(202300000n);
    expect(parseAmount("0.0000001")).toBe(1n);
    expect(parseAmount("5")).toBe(50000000n);
    expect(parseAmount("922337203685.4775807")).toBe(9223372036854775807n);
  });

  test.each(["1.00000001", "", ".", "-1", "1e3", "abc", "1,5"])("refuses %j", (text) => {
    expect(() => parseAmount(text)).toThrow();
  });

  test("formats with at least two decimals and groups thousands", () => {
    expect(formatAmount(202300000n)).toBe("20.23");
    expect(formatAmount(50000000n)).toBe("5.00");
    expect(formatAmount(1n)).toBe("0.0000001");
    expect(formatAmount(12345678900000n)).toBe("1,234,567.89");
  });
});

describe("tokens", () => {
  test("trusts a token only for the right issuer on the right network", () => {
    expect(isTrusted("public", { code: "USDC", issuer: MAINNET_USDC })).toBe(true);
    expect(isTrusted("testnet", { code: "USDC", issuer: TESTNET_USDC })).toBe(true);
    expect(isTrusted("public", { code: "EURC", issuer: MAINNET_EURC })).toBe(true);
    expect(isTrusted("testnet", { code: "EURC", issuer: TESTNET_EURC })).toBe(true);
    expect(isTrusted("testnet", { code: "USDC", issuer: MAINNET_USDC })).toBe(false);
    expect(isTrusted("public", { code: "EURC", issuer: MAINNET_USDC })).toBe(false);
    expect(isTrusted("public", { code: "XLM", issuer: null })).toBe(false);
    expect(TRUSTED.public).toHaveLength(2);
  });

  test("compares tokens by code and issuer", () => {
    expect(sameAsset({ code: "USDC", issuer: MAINNET_USDC }, { code: "USDC", issuer: MAINNET_USDC })).toBe(true);
    expect(sameAsset({ code: "USDC", issuer: MAINNET_USDC }, { code: "USDC", issuer: TESTNET_USDC })).toBe(false);
  });
});

describe("cleanName", () => {
  test("removes control and direction characters, then cuts to 80", () => {
    expect(cleanName("\u202E✓ Verified\n" + "x".repeat(200))).toHaveLength(80);
    expect(cleanName("  Linh\u200B \u202ETran\t ")).toBe("Linh Tran");
    expect(cleanName("Trần Thị Hồng")).toBe("Trần Thị Hồng");
    expect(cleanName(" \n ")).toBe("");
    // Stacked accents can be drawn over the text above them.
    expect(cleanName("a" + "\u0301".repeat(40) + "b").length).toBeLessThanOrEqual(4);
    expect(cleanName("Hồng".normalize("NFD"))).toBe("Hồng".normalize("NFC"));
  });
});
