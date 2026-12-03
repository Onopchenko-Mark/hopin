import { describe, expect, test } from "vitest";
import { formatCents, formatPricePerLitre, parseDollars } from "./money";

describe("formatCents", () => {
  test("formats cents as Canadian dollars", () => {
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(185)).toBe("$1.85");
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(-250)).toBe("-$2.50");
  });
});

describe("formatPricePerLitre", () => {
  test("shows a gas price with two or three decimals", () => {
    expect(formatPricePerLitre(1.5)).toBe("$1.50");
    expect(formatPricePerLitre(2)).toBe("$2.00");
    expect(formatPricePerLitre(10)).toBe("$10.00");
    expect(formatPricePerLitre(1.459)).toBe("$1.459");
    expect(formatPricePerLitre(0)).toBe("$0.00");
  });
});

describe("parseDollars", () => {
  test("reads dollars as whole cents", () => {
    expect(parseDollars("12")).toBe(1200);
    expect(parseDollars("12.3")).toBe(1230);
    expect(parseDollars(" $12.34 ")).toBe(1234);
    expect(parseDollars("0.07")).toBe(7);
    expect(parseDollars("5.")).toBe(500);
    expect(parseDollars(".5")).toBe(50);
    // 0.29 * 100 is 28.999... in floating point
    expect(parseDollars("0.29")).toBe(29);
  });

  test("rejects anything else", () => {
    for (const text of ["", ".", "$", "abc", "-1", "1.234", "1,000", "1e3"]) {
      expect(parseDollars(text)).toBeNull();
    }
  });
});
