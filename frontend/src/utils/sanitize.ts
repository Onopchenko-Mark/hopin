import sanitizeHtml from "sanitize-html";

export function sanitizeText(input: string) {
  if (!input || typeof input !== "string") return "";
  return sanitizeHtml(input, {
    allowedTags: [],
    allowedAttributes: {},
    textFilter: (text) => text.trim(),
  });
}

export function sanitizeName(name: string) {
  const sanitized = sanitizeText(name).trim();
  // The same rule as the backend: letters and digits of any script,
  // combining accents, spaces and , . ' -
  const nameRegex = /^[\p{L}\p{M}\p{N} ,.'-]+$/u;
  return nameRegex.test(sanitized) ? sanitized : "";
}

// Emails are case-insensitive; the backend stores them lowercase
export function sanitizeEmail(email: string) {
  const sanitized = sanitizeText(email).trim().toLowerCase();
  const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  return emailRegex.test(sanitized) ? sanitized : "";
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

  if (!/(?=.*[@$!%*?&])/.test(password)) {
    return {
      isValid: false,
      message: "Password must include at least one special character (@$!%*?&)",
    };
  }

  return { isValid: true, message: "Password is valid" };
}
