import { z } from "zod";

// A string field, with a message that says whether it was missing or not text
export const text = () =>
  z.string({
    error: (issue) =>
      issue.input === undefined ? "is required" : "must be text",
  });

// Emails are stored lowercase, so the same address in another case is the
// same account. The pattern allows ' (Google Workspace usernames) and
// punycode TLDs but still leaves no room for markup. Keep it in sync with
// frontend/src/utils/sanitize.ts.
export const emailSchema = text()
  .trim()
  .toLowerCase()
  .max(254, "must be at most 254 characters")
  .regex(
    /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/,
    "is not a valid email address",
  );

// Letters and digits of any script, combining accents, spaces and , . ' -
// Anything else, such as < or &, is rejected rather than escaped.
const NAME_CHARS = /^[\p{L}\p{M}\p{N} ,.'-]+$/u;
export const nameSchema = text()
  .transform((name) => name.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "is required")
      .max(100, "must be at most 100 characters")
      .regex(
        NAME_CHARS,
        "may only contain letters, digits, spaces and , . ' -",
      ),
  );

// Turns the characters a name may not have into spaces, for names from
// elsewhere such as a Google account
export const toNameChars = (value) =>
  String(value ?? "").replace(/[^\p{L}\p{M}\p{N} ,.'-]/gu, " ");

export const newPasswordSchema = text()
  .min(8, "must be at least 8 characters long")
  .max(128, "must be at most 128 characters")
  .regex(/[a-z]/, "must include a lowercase letter")
  .regex(/[A-Z]/, "must include an uppercase letter")
  .regex(/\d/, "must include a number")
  .regex(/[@$!%*?&]/, "must include one of @$!%*?&");
