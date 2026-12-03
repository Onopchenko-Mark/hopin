// The backend's rule: letters and digits of any script, combining accents,
// spaces and , . ' -, at most 100 characters once trimmed and with runs of
// whitespace collapsed. Returns the name as the backend will store it.
export function validateName(input: string) {
  const name = input.trim().replace(/\s+/g, " ");
  if (!name) return { name, error: "Please enter a name" };
  if (name.length > 100) {
    return { name, error: "A name can be at most 100 characters long" };
  }
  if (!/^[\p{L}\p{M}\p{N} ,.'-]+$/u.test(name)) {
    return {
      name,
      error: "A name may only contain letters, digits, spaces and , . ' -",
    };
  }
  return { name, error: null };
}

// Emails are case-insensitive; the backend stores them lowercase. The same
// pattern as the backend's: it allows ' (Google Workspace usernames) and
// punycode TLDs but still leaves no room for markup.
export function sanitizeEmail(email: string) {
  const sanitized = (email ?? "").trim().toLowerCase();
  return /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(
    sanitized,
  )
    ? sanitized
    : "";
}

export function validatePassword(password: string) {
  if (!password || typeof password !== "string") {
    return { isValid: false, message: "Password is required" };
  }

  if (password.length < 8) {
    return {
      isValid: false,
      message: "Password must be at least 8 characters long",
    };
  }

  // The server hashes only the first 72 bytes, so it refuses longer ones
  if (new TextEncoder().encode(password).length > 72) {
    return {
      isValid: false,
      message:
        "Password can be at most 72 bytes long (72 plain characters, fewer with accents or emoji)",
    };
  }

  if (!/(?=.*[a-z])/.test(password)) {
    return {
      isValid: false,
      message: "Password must include at least one lowercase character",
    };
  }

  if (!/(?=.*[A-Z])/.test(password)) {
    return {
      isValid: false,
      message: "Password must include at least one uppercase character",
    };
  }

  if (!/(?=.*\d)/.test(password)) {
    return {
      isValid: false,
      message: "Password must include at least one number",
    };
  }

  if (!/(?=.*[@$!%*?&])/.test(password)) {
    return {
      isValid: false,
      message: "Password must include at least one special character (@$!%*?&)",
    };
  }

  return { isValid: true, message: "Password is valid" };
}
