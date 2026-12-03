import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");

// sRGB channels 0-255 of a #rgb, #rrggbb or hsl()/hsla() color
const rgb = (color: string): number[] => {
  if (color.startsWith("#")) {
    const hex = color.length === 4 ? color.replace(/\w/g, "$&$&") : color;
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }
  const [h, s, l] = color.match(/[\d.]+/g)!.map(Number);
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
};

// WCAG contrast ratio of two colors
const contrast = (a: string, b: string) => {
  const lum = (c: string) => {
    const [r, g, bl] = rgb(c).map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test("white labels read on every stop of the orange button gradient", () => {
  const body = css.match(
    /--button-orange-gradient:\s*linear-gradient\(([^;]*)\);/,
  )![1];
  expect(body).not.toContain("var(");
  const stops = body.match(/#[0-9a-f]{6}/gi)!;
  expect(stops.length).toBeGreaterThanOrEqual(2);
  for (const stop of stops)
    expect(contrast(stop, "#ffffff")).toBeGreaterThanOrEqual(4.5);
});

test("disabled buttons look inactive", () => {
  expect(css).toMatch(/button:disabled\s*\{\s*cursor: not-allowed;/);
  expect(css).not.toMatch(/(^|\n)button\s*\{/);
  const btn = css.match(/\n {2}\.btn \{([^}]*)\}/)![1];
  expect(btn).toContain("disabled:opacity-60");
  // Hover and press effects only on enabled ones
  expect(btn).not.toMatch(/(^|\s)(hover|active):/);
});

// A size class on a heading must not switch it to the body font
test("size classes leave the font alone", () => {
  expect(css).not.toMatch(/\.text-(xl|lg|base)\s*\{[^}]*font-(body|family)/);
});

// A heading's size class sets its line height, and all levels share one
// tracking
test("headings take their leading from their size", () => {
  const base = css.slice(
    css.indexOf("@layer base"),
    css.indexOf("@layer components"),
  );
  for (const [, body] of base.matchAll(/\bh[1-6]\s*\{([^}]*)\}/g))
    expect(body).not.toMatch(/leading-|tracking-tighter/);
  expect(base).toMatch(/h5,\s*h6\s*\{\s*@apply font-heading tracking-tight;/);
});

// Fields draw their edge in gray-400 (see inputStyles), which needs 3:1
test("field edges stand out from the surface in both themes", () => {
  const dark = css.slice(css.indexOf("@variant dark {\n    color-scheme"));
  for (const palette of [css, dark]) {
    const token = (name: string) =>
      palette.match(new RegExp(`--color-${name}:\\s*([^;]+);`))![1];
    expect(
      contrast(token("gray-400"), token("surface")),
    ).toBeGreaterThanOrEqual(3);
  }
});
