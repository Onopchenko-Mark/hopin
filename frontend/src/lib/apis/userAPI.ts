import { Coordinates, Place } from "@/types/location";
import { User } from "@/types/user";
import { getAuthenticatedApi, getCachedSession } from "./api";
import { AxiosError } from "axios";
import { handleApiError } from "@/utils/apiUtils";

export const userApi = {
  updateProfile: async (userData: FormData) => {
    const session = await getCachedSession();

    if (!session?.accessToken || !session?.userId) {
      throw new Error("Authentication required. Please sign in again.");
    }

    try {
      // For FormData, we need to remove the Content-Type header to let the browser set it
      const response = await (
        await getAuthenticatedApi()
      ).patch(`/users/${session.userId}`, userData, {
        headers: {
          // Remove Content-Type to let browser set multipart/form-data with boundary
          "Content-Type": undefined,
        },
      });

      return response.data;
    } catch (error) {
      handleApiError(error as AxiosError);
    }
  },

  updateLocation: async (coordinates: Coordinates) => {
    try {
      const session = await getCachedSession();
      if (!session?.accessToken || !session?.userId) {
        throw new Error("Authentication required. Please sign in again.");
      }

      const authenticatedApi = getAuthenticatedApi();
      const response = await authenticatedApi.then((api) =>
        api.patch(
          `/users/${session.userId}/position?field=location`,
          coordinates,
        ),
      );

      return response.data;
    } catch (error) {
      handleApiError(error as AxiosError);
    }
  },

  // Sets the user's destination, or clears it when place is null. Resolves
  // to the updated user.
  setDestination: async (place: Place | null): Promise<User> => {
    const session = await getCachedSession();
    if (!session?.accessToken || !session?.userId) {
      throw new Error("Authentication required. Please sign in again.");
    }

    try {
      const api = await getAuthenticatedApi();
      const url = `/users/${session.userId}/destination`;
      const response = place
        ? await api.patch(url, {
            name: place.name,
            address: place.address,
            location: place.location,
          })
        : await api.delete(url);
      return response.data;
    } catch (error) {
      return handleApiError(error as AxiosError);
    }
  },

  deleteUser: async () => {
    const session = await getCachedSession();

    if (!session?.accessToken || !session?.userId) {
      throw new Error("Authentication required. Please sign in again.");
    }

    try {
      const authenticatedApi = getAuthenticatedApi();
      const response = await authenticatedApi.then((api) =>
        api.delete(`/users/${session.userId}`),
      );

      // The API returns 204 No Content for successful deletion
      if (response.status === 204) {
        return { success: true };
      }
      return response.data;
    } catch (error) {
      handleApiError(error as AxiosError);
    }
  },

  // Stripe's status, and whether it unlocks the paid features (always true
  // when Stripe is off)
  getSubscriptionStatus: async (): Promise<{
    subscriptionStatus: string;
    subscribed: boolean;
  }> => {
    try {
      const session = await getCachedSession();
      if (!session?.accessToken || !session?.userId) {
        throw new Error("Authentication required. Please sign in again.");
      }
      const response = await getAuthenticatedApi().then((api) =>
        api.get(`/users/${session.userId}/subscription-status`),
      );
      return response.data;
    } catch (error) {
      return handleApiError(error as AxiosError);
    }
  },
};
