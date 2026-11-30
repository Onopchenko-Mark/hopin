import { AxiosError } from "axios";

const fallbackMessages: Record<number, string> = {
  401: "Authentication required. Please sign in again.",
  403: "You are not authorized to perform this action.",
  404: "Resource not found. Please refresh and try again.",
  429: "Too many attempts. Please try again later.",
};

// A failed request; status is unset when no response arrived
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

// Rethrows a failed request as an ApiError whose message can be shown to the
// user. The API answers every error with { error: "message" }.
export const handleApiError = (error: AxiosError): never => {
  if (!error.response) {
    throw new ApiError(
      error.request
        ? "Network error. Please check your connection and try again."
        : `Request error: ${error.message}`,
    );
  }
  const { status, data } = error.response;
  const message = (data as { error?: unknown } | undefined)?.error;
  throw new ApiError(
    typeof message === "string" && message
      ? message
      : (fallbackMessages[status] ?? `Request failed with status ${status}`),
    status,
  );
};
