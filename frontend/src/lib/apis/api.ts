import axios from "axios";
import { Session } from "next-auth";
import { getSession, signOut } from "next-auth/react";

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

// There is no token refresh, so a backend token that expired or was revoked
// ends the session; the sign-in page then says why
let expiring = false;
export const expireSession = () => {
  if (expiring) return;
  expiring = true;
  signOut({ callbackUrl: "/?expired=1" });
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
