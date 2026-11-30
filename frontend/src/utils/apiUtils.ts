import { AxiosError } from "axios";

const fallbackMessages: Record<number, string> = {
  401: "Authentication required. Please sign in again.",
  403: "You are not authorized to perform this action.",
  404: "Resource not found. Please refresh and try again.",
  429: "Too many attempts. Please try again later.",
};

// Rethrows a failed request as an Error whose message can be shown to the
// user. The API answers every error with { error: "message" }.
export const handleApiError = (error: AxiosError): never => {
  if (!error.response) {
    throw new Error(
      error.request
        ? "Network error. Please check your connection and try again."
        : `Request error: ${error.message}`,
    );
  }
  const { status, data } = error.response;
  const message = (data as { error?: unknown } | undefined)?.error;
  throw new Error(
    typeof message === "string" && message
      ? message
      : (fallbackMessages[status] ?? `Request failed with status ${status}`),
  );
};
