import { AxiosError } from "axios";
import { handleApiError } from "@/utils/apiUtils";
import { getApi, getAuthenticatedApi } from "./api";

// What the backend allows: preset amounts in cents, and whether its Stripe
// key is a test key
export type DonationOptions = {
  amounts: number[];
  currency: string;
  testMode: boolean;
};

export const donationApi = {
  getOptions: async (): Promise<DonationOptions> => {
    try {
      return (await getApi().get("/donations/options")).data;
    } catch (error) {
      return handleApiError(error as AxiosError);
    }
  },

  // Resolves to the Stripe Checkout page to send the user to. Stripe sends
  // them back to returnTo, the page they are on.
  createCheckout: async (
    amount: number,
    returnTo: string,
  ): Promise<{ url: string }> => {
    try {
      const api = await getAuthenticatedApi();
      return (await api.post("/donations/checkout", { amount, returnTo })).data;
    } catch (error) {
      return handleApiError(error as AxiosError);
    }
  },
};
