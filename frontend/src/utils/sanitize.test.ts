import { expect, test } from "vitest";
import { sanitizeEmail, validateName } from "./sanitize";

test.each([
  ["Mark Onopchenko", "Mark Onopchenko"],
  ["  Zo\u00eb   O'Brien-Smith ", "Zo\u00eb O'Brien-Smith"],
  ["R2-D2", "R2-D2"],
  ["\u674e\u5c0f\u9f99", "\u674e\u5c0f\u9f99"],
])("accepts %j as %j", (input, name) => {
  expect(validateName(input)).toEqual({ name, error: null });
});

test.each([
  ["", "Please enter a name"],
  ["   ", "Please enter a name"],
  ["a".repeat(101), "A name can be at most 100 characters long"],
  [
    "<b>Mark</b>",
    "A name may only contain letters, digits, spaces and , . ' -",
  ],
  ["Mark!", "A name may only contain letters, digits, spaces and , . ' -"],
])("rejects %j", (input, error) => {
  expect(validateName(input).error).toBe(error);
});

test.each([
  [" Mark@Example.COM ", "mark@example.com"],
  ["<b>mark@example.com</b>", ""],
  ["mark@example", ""],
  ["O'Brien@Acme.com", "o'brien@acme.com"],
  ["ivan@site.xn--p1ai", "ivan@site.xn--p1ai"],
  ["a@xn--80ak6aa92e.com", "a@xn--80ak6aa92e.com"],
  ["ann@", ""],
  ["a b@c.com", ""],
  ['"a"@b.com', ""],
  ["a@b.c1", ""],
])("sanitizeEmail(%j) is %j", (input, email) => {
  expect(sanitizeEmail(input)).toBe(email);
});
