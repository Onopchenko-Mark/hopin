import { getApi, getAuthenticatedApi, getCachedSession } from "./api";
import { handleApiError } from "@/utils/apiUtils";
import { AxiosError } from "axios";

export interface SignupData {
  email: string;
  password: string;
  name: string;
}

export interface AuthResponse {
  id: string;
  accessToken: string;
  message?: string;
}

export const authApi = {
  /**
   * Sign up a new user
   */
  signup: async ({
    email,
    password,
    name,
  }: SignupData): Promise<AuthResponse> => {
    try {
      const api = getApi();
      const response = await api.post("/auth/signup", {
        email,
        password,
        name,
      });

      return response.data;
    } catch (error) {
      return handleApiError(error as AxiosError);
    }
  },

  /**
   * Get current user information using session
   */
  getCurrentUser: async () => {
    const session = await getCachedSession();

    if (!session?.accessToken) {
      throw new Error(
        "Authentication token not available. Please sign in again.",
      );
    }

    try {
      const authenticatedApi = await getAuthenticatedApi();
      const response = await authenticatedApi.get("/auth/me");
      return response.data;
    } catch (error) {
      return handleApiError(error as AxiosError);
    }
  },

  /**
   * Revokes the backend token. The caller then ends the NextAuth session;
   * doing that here too would start a second sign-out that the first one's
   * redirect aborts. A 401 (the token already expired or was revoked) is
   * ignored like any failure: the caller has claimed the sign-out, so it
   * does not end the session a second time.
   */
  signOut: async (): Promise<{ message: string }> => {
    try {
      const session = await getCachedSession();

      if (session?.accessToken) {
        const authenticatedApi = await getAuthenticatedApi();
        // No body: the API's JSON parser refuses a "null" one. An
        // unresponsive backend must not hold up the sign-out.
        await authenticatedApi.post("/auth/signout", undefined, {
          timeout: 5000,
        });
      }
    } catch (error) {
      console.warn(
        "Backend signout failed, but continuing with client cleanup:",
        error,
      );
    }

    return { message: "Signed out successfully" };
  },
};
