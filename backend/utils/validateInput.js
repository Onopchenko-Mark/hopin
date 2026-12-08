import { z } from "zod";

// A string field, with a message that says whether it was missing or not text
export const text = () =>
  z.string({
    error: (issue) =>
      issue.input === undefined ? "is required" : "must be text",
  });

const coordinate = (limit) => z.number().min(-limit).max(limit);
export const locationSchema = z.object({
  latitude: coordinate(90),
  longitude: coordinate(180),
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

// bcrypt only hashes the first 72 bytes, so refuse what it would ignore
const MAX_PASSWORD_BYTES = 72;
export const newPasswordSchema = text()
  .min(8, "must be at least 8 characters long")
  .refine(
    (p) => Buffer.byteLength(p, "utf8") <= MAX_PASSWORD_BYTES,
    `must be at most ${MAX_PASSWORD_BYTES} bytes (${MAX_PASSWORD_BYTES} plain characters, fewer with accents or emoji)`,
  )
  .regex(/[a-z]/, "must include a lowercase letter")
  .regex(/[A-Z]/, "must include an uppercase letter")
  .regex(/\d/, "must include a number")
  .regex(/[@$!%*?&]/, "must include one of @$!%*?&");

// An encoded polyline uses only the characters "?" to "~" (ASCII 63 to 126),
// and each value ends with one from "?" to "^" (63 to 94). Two points take at
// least four of them.
const POLYLINE = /^[\x3F-\x7E]{3,}[\x3F-\x5E]$/;

// Whether a polyline6 decodes to 2 to maxPoints points that are all on the
// earth, so a client can fit the map to it. Each value is a run of 5-bit
// chunks, the last below 0x20, holding the zigzag-encoded change of the
// latitude or longitude in millionths of a degree.
export const isRouteGeometry = (geometry, maxPoints) => {
  if (!POLYLINE.test(geometry)) return false;
  const coordinate = [0, 0]; // latitude, longitude
  let values = 0;
  let value = 0;
  let chunks = 0;
  for (let i = 0; i < geometry.length; i++) {
    const chunk = geometry.charCodeAt(i) - 63;
    // 6 chunks hold a change of 360 degrees
    if (chunk < 0 || chunk > 63 || chunks === 6) return false;
    value += (chunk & 0x1f) * 32 ** chunks++;
    if (chunk >= 0x20) continue;
    const axis = values++ % 2;
    coordinate[axis] += value % 2 ? -(value + 1) / 2 : value / 2;
    if (Math.abs(coordinate[axis]) > (axis ? 180e6 : 90e6)) return false;
    if (values > 2 * maxPoints) return false;
    value = chunks = 0;
  }
  return chunks === 0 && values >= 4 && values % 2 === 0;
};
