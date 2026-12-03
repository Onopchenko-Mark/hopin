import { expect, test } from "vitest";
import { inputStyles } from "./BaseInput";

// A divider shade is too faint to show where a field is
test("a field's edge uses the shade that stands out from the surface", () => {
  expect(inputStyles).toMatch(/\boutline-gray-400\b/);
  expect(inputStyles).not.toMatch(/outline-gray-(100|200|300)\b/);
});
