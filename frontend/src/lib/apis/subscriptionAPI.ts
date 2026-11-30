import { getAuthenticatedApi, getCachedSession } from "./api";

export const subscriptionApi = {
  createCheckoutSession: async (plan: string) => {
    const session = await getCachedSession();
    if (!session?.accessToken || !session?.userId) {
      throw new Error("Authentication required. Please sign in again.");
    }
    const response = await getAuthenticatedApi().then((api) =>
      api.post("subscriptions/checkout-subscription", {
        plan,
      }),
    );

    return response.data;
  },

  createPortalSession: async () => {
    const session = await getCachedSession();
    if (!session?.accessToken || !session?.userId) {
      throw new Error("Authentication required. Please sign in again.");
    }
    const response = await getAuthenticatedApi().then((api) =>
      api.post("subscriptions/create-portal-session"),
    );
    window.location.href = response.data.url;
  },

  getSubscriptionDetail: async () => {
    const session = await getCachedSession();
    if (!session?.accessToken || !session?.userId) {
      throw new Error("Authentication required. Please sign in again.");
    }
    const response = await getAuthenticatedApi().then((api) =>
      api.get(`subscriptions/${session.userId}`),
    );
    return response.data;
  },
};
