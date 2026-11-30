import { getApi, getAuthenticatedApi, getCachedSession } from "./api";
import { handleApiError } from "@/utils/apiUtils";
import { AxiosError } from "axios";

export interface SignupData {
  email: string;
  password: string;
  name: string;
}

export interface SigninData {
  email: string;
  password: string;
}

export interface AuthResponse {
  id: string;
  accessToken: string;
  message?: string;
}

/**
 * Get current session information
 */
export const getCurrentSession = async () => {
  try {
    const session = await getCachedSession();
    return session;
  } catch (error) {
    console.error("Error getting current session:", error);
    return null;
  }
};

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
      console.error("Signup error:", error);
      return handleApiError(error as AxiosError);
    }
  },

  /**
   * Sign in an existing user
   * Note: This is primarily for credential-based login
   * For NextAuth integration, use the NextAuth signin method
   */
  signin: async ({ email, password }: SigninData): Promise<AuthResponse> => {
    try {
      const api = getApi();
      const response = await api.post("/auth/signin", {
        email,
        password,
      });

      return response.data;
    } catch (error) {
      console.error("Signin error:", error);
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
      console.error("Get current user error:", error);
      return handleApiError(error as AxiosError);
    }
  },

  /**
   * Revokes the backend token. The caller then ends the NextAuth session;
   * doing that here too would start a second sign-out that the first one's
   * redirect aborts.
   */
  signOut: async (): Promise<{ message: string }> => {
    try {
      const session = await getCachedSession();

      if (session?.accessToken) {
        const authenticatedApi = await getAuthenticatedApi();
        await authenticatedApi.post("/auth/signout");
      }
    } catch (error) {
      console.warn(
        "Backend signout failed, but continuing with client cleanup:",
        error,
      );
    }

    return { message: "Signed out successfully" };
  },

  /**
   * Get current session
   */
  getCurrentSession,

  /**
   * Refresh user session data
   */
  refreshSession: async () => {
    try {
      const session = await getCachedSession();
      if (!session) {
        throw new Error("No active session found");
      }

      // Simply call getCurrentUser to get fresh data
      const userData = await authApi.getCurrentUser();
      return userData;
    } catch (error) {
      console.error("Error refreshing session:", error);
      throw error;
    }
  },

};
