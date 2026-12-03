import axios from "axios";
import { Session } from "next-auth";
import { getSession, signOut } from "next-auth/react";
import { expiredUrl } from "@/lib/expiredUrl";

export const SERVER_URI =
  process.env.NEXT_PUBLIC_SERVER_URI || "http://localhost:8080";

// Api instance for unauthenticated requests
// This is used for public endpoints that do not require authentication
// such as fetching all users or public user profiles
export const getApi = () => {
  const api = axios.create({
    baseURL: `${SERVER_URI}/api`,
    headers: {
      "Content-Type": "application/json",
    },
  });
  return api;
};

// The session is fetched once per page load rather than on every request;
// useSyncUser keeps it current when NextAuth refetches it
let cachedSession: Promise<Session | null> | undefined;
export const setCachedSession = (session: Session | null) => {
  cachedSession = Promise.resolve(session);
};
export const getCachedSession = () => (cachedSession ??= getSession());

// One sign-out per page: the first to start owns the redirect. Otherwise a
// 401 for the token a sign-out has just revoked, or a second click, would
// start another sign-out to a different page. The page load that ends a
// sign-out resets this; one that fails to navigate releases it.
let ending = false;
export const claimSignOut = () => !ending && (ending = true);
export const releaseSignOut = () => {
  ending = false;
};

export const endSession = (callbackUrl: string) => {
  if (claimSignOut()) signOut({ callbackUrl });
};

// The session ended under a loaded page (another tab signed out) or could
// not be fetched. A reload lets the middleware decide: no cookie goes to "/",
// a live one comes back to the same page.
export const reloadEndedSession = () => {
  if (claimSignOut()) window.location.reload();
};

// There is no token refresh, so a backend token that expired or was revoked
// ends the session; the sign-in page then says why
export const expireSession = () => {
  if (!claimSignOut()) return;
  getCachedSession()
    .catch(() => null)
    .then((session) =>
      signOut({ callbackUrl: expiredUrl(session?.accessToken) }),
    );
};

// This is used for endpoints that require authentication
export const getAuthenticatedApi = async () => {
  const token = (await getCachedSession())?.accessToken;
  if (!token) {
    throw new Error("No authentication token available. Please sign in again.");
  }

  const authenticatedApi = axios.create({
    baseURL: `${SERVER_URI}/api`,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  // The API answers 401 only when the token itself is bad
  authenticatedApi.interceptors.response.use(undefined, (error) => {
    if (error.response?.status === 401) expireSession();
    return Promise.reject(error);
  });

  return authenticatedApi;
};
