import axios from "axios";
import { getSession } from "next-auth/react";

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

// This is used for endpoints that require authentication
export const getAuthenticatedApi = async () => {
  const session = await getSession();

  const authenticatedApi = axios.create({
    baseURL: `${SERVER_URI}/api`,
    headers: {
      "Content-Type": "application/json",
    },
  });

  if (session?.accessToken) {
    authenticatedApi.defaults.headers.common["Authorization"] =
      `Bearer ${session.accessToken}`;
  } else {
    throw new Error("No authentication token available. Please sign in again.");
  }

  return authenticatedApi;
};
