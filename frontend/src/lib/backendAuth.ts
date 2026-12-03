export const UNREACHABLE = "Could not reach the server. Please try again.";

// POSTs a sign-in to the backend for NextAuth, whose client shows the message
// of whatever this throws. A network failure becomes UNREACHABLE and an error
// status the backend's own { error } message or `fallback`, so raw exception
// text such as "fetch failed" never reaches the user.
export async function postToBackend(
  url: string,
  init: RequestInit,
  fallback: string,
) {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", ...init });
  } catch (err) {
    console.error("Backend unreachable:", err);
    throw new Error(UNREACHABLE);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || fallback);
  return body;
}
