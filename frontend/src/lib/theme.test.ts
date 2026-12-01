// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { parseTheme, setTheme } from "./theme";

describe("theme", () => {
  afterEach(() => setTheme("system"));

  it("treats anything but light or dark as system", () => {
    expect(parseTheme("dark")).toBe("dark");
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme(undefined)).toBe("system");
    expect(parseTheme("blue")).toBe("system");
  });

  it("applies a chosen theme and saves it in a cookie", () => {
    setTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.cookie).toContain("theme=dark");
    setTheme("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.cookie).toContain("theme=system");
  });
});
