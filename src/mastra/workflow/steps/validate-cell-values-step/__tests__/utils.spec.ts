import { describe, expect, it } from "bun:test";
import { applyFixer, checkRule } from "../utils";

describe("checkRule > date", () => {
  it("accepts a valid YYYY-MM-DD date", () => {
    expect(
      checkRule("2024-01-15", { type: "date", format: "YYYY-MM-DD" }),
    ).toBeNull();
  });

  it("rejects a YYYY-MM-DD value with an invalid month", () => {
    expect(
      checkRule("2024-13-01", { type: "date", format: "YYYY-MM-DD" }),
    ).not.toBeNull();
  });

  it("rejects a YYYY-MM-DD value with an invalid day", () => {
    expect(
      checkRule("2024-01-32", { type: "date", format: "YYYY-MM-DD" }),
    ).not.toBeNull();
  });

  it("rejects a value that does not match YYYY-MM-DD pattern", () => {
    expect(
      checkRule("01/15/2024", { type: "date", format: "YYYY-MM-DD" }),
    ).not.toBeNull();
  });

  it("accepts a valid MM/DD/YYYY date", () => {
    expect(
      checkRule("01/15/2024", { type: "date", format: "MM/DD/YYYY" }),
    ).toBeNull();
  });

  it("rejects a MM/DD/YYYY value with invalid month", () => {
    expect(
      checkRule("13/01/2024", { type: "date", format: "MM/DD/YYYY" }),
    ).not.toBeNull();
  });

  it("accepts a valid DD/MM/YYYY date", () => {
    expect(
      checkRule("15/01/2024", { type: "date", format: "DD/MM/YYYY" }),
    ).toBeNull();
  });

  it("rejects a DD/MM/YYYY value with invalid day", () => {
    expect(
      checkRule("32/01/2024", { type: "date", format: "DD/MM/YYYY" }),
    ).not.toBeNull();
  });

  it("accepts a valid YYYY-MM-DDTHH:mm:ss datetime", () => {
    expect(
      checkRule("2024-01-15T10:30:59", {
        type: "date",
        format: "YYYY-MM-DDTHH:mm:ss",
      }),
    ).toBeNull();
  });

  it("rejects a malformed datetime string", () => {
    expect(
      checkRule("2024-01-15 10:30:59", {
        type: "date",
        format: "YYYY-MM-DDTHH:mm:ss",
      }),
    ).not.toBeNull();
  });

  it("falls back to Date.parse when no format is specified", () => {
    expect(checkRule("not-a-date", { type: "date" })).not.toBeNull();
    expect(checkRule("2024-01-15", { type: "date" })).toBeNull();
  });

  it("falls back to Date.parse for an unrecognized format string", () => {
    expect(
      checkRule("2024-01-15", { type: "date", format: "UNKNOWN" }),
    ).toBeNull();
    expect(
      checkRule("not-a-date", { type: "date", format: "UNKNOWN" }),
    ).not.toBeNull();
  });
});

describe("applyFixer > stripNonNumeric", () => {
  it.each([
    ["$42.00", "42.00"],
    ["-42.5", "-42.5"],
    ["$-99.99", "-99.99"],
    ["-$5", "-5"],
    ["+5", "5"],
    ["-5 kg", "-5"],
    ["200 units", "200"],
    ["Rs.100", "100"],
    ["Rs. 1,234", "1234"],
    ["$.50", ".50"],
    ["$1,234.56", "1234.56"],
    ["$1,234", "1234"],
    ["1,234,567 units", "1234567"],
    ["100.", "100"],
    ["300 kg", "300"],
    ["12 months", "12"],
  ])("extracts the only number from %p as %p", (value, expected) => {
    expect(applyFixer(value, "stripNonNumeric")).toBe(expected);
  });

  it.each([
    "abc",
    "n/a",
    "",
    "12 items (box of 6)",
    "1-2",
    "5 - 10",
    "1e3",
    "0x1A",
    "1 000",
    "1,5",
    "$9,99",
    "1.234,56",
    "0,500",
    "1 234,56",
    "1,2345",
    "12,34,567",
    "1.5.2",
    "(5)",
    "5-",
    "- 5",
    "\u22125",
    "SKU-100",
    "1.5k",
    "2 million",
    "$3M",
    "4bn",
    "5 m",
  ])("leaves the ambiguous value %p untouched", (value) => {
    expect(applyFixer(value, "stripNonNumeric")).toBe(value);
  });
});
