"use client";

import { useState, useEffect } from "react";
import { subscriptionApi } from "../../../../lib/apis/subscriptionAPI";
import { useUserStore } from "@/stores/UserStore";
import toast from "react-hot-toast";
import { userApi } from "@/lib/apis/userAPI";

// GET /api/subscriptions/:userId; the dates arrive as ISO strings
type SubscriptionInfo = {
  name: string;
  interval: string;
  amount: string;
  nextBillingDate: string;
  startDate: string;
};

// Back from Stripe Checkout (?checkout=success) the subscription only counts
// once Stripe's webhook has reached the backend, so the page asks again every
// POLL_MS for up to POLL_TIMEOUT_MS
const POLL_MS = 2000;
const POLL_TIMEOUT_MS = 30_000;

// Statuses of a subscription whose payment needs fixing in the portal
const NEEDS_ATTENTION = ["paused", "past_due", "unpaid", "incomplete"];

const Spinner = ({ text }: { text: string }) => (
  <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
    <div className="max-w-md mx-auto text-center">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500 mx-auto"></div>
      <p className="mt-4 text-gray-600">{text}</p>
    </div>
  </div>
);

function SubscriptionDetail() {
  const user = useUserStore((s) => s.user);
  // Stripe's status, "confirming" while waiting for the webhook, "unconfirmed"
  // once that took too long, or "error"
  const [status, setStatus] = useState<string>();
  const [subscriptionData, setSubscriptionData] =
    useState<SubscriptionInfo | null>(null);
  const [isLoadingStripe, setLoadingStripe] = useState(false);

  // The API takes the user from the session. The status is set last, so the
  // spinner stays until an active plan's details arrive.
  useEffect(() => {
    const confirming =
      new URLSearchParams(window.location.search).get("checkout") === "success";
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const load = async () => {
      try {
        const { subscriptionStatus, subscribed } =
          await userApi.getSubscriptionStatus();
        if (cancelled) return;
        if (confirming && !subscribed) {
          if (Date.now() - started >= POLL_TIMEOUT_MS) {
            setStatus("unconfirmed");
            return;
          }
          setStatus("confirming");
          timer = setTimeout(load, POLL_MS);
          return;
        }
        if (subscribed) {
          const detail = await subscriptionApi.getSubscriptionDetail();
          if (cancelled) return;
          setSubscriptionData(detail);
          if (confirming) toast.success("You are subscribed. Thank you!");
        }
        setStatus(subscriptionStatus);
      } catch (error) {
        console.error("Failed to load the subscription:", error);
        if (!cancelled) setStatus("error");
      }
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const openPortal = () =>
    subscriptionApi
      .createPortalSession()
      .catch(() => toast.error("Could not open the subscription portal."));

  if (!status) return <Spinner text="Loading subscription details..." />;
  if (status === "confirming") {
    return <Spinner text="Confirming your payment with Stripe..." />;
  }

  if (status === "unconfirmed") {
    return (
      <div className="max-w-md mx-auto py-12 text-center text-gray-600">
        <p>
          Stripe has not confirmed your payment yet. This can take a minute:
          reload this page to check again. Everything else in HopIn works in the
          meantime.
        </p>
        <button
          type="button"
          className="mt-6 bg-gray-100 text-gray-700 font-medium py-3 px-4 rounded-lg hover:bg-gray-200"
          onClick={() => window.location.reload()}
        >
          Check again
        </button>
      </div>
    );
  }

  if (status === "error") {
    return (
      <p className="py-12 text-center text-gray-600">
        Could not load your subscription. Please try again later.
      </p>
    );
  }

  if (subscriptionData) {
    return (
      <div>
        <div className="max-w-md mx-auto">
          <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden">
            {/* Plan Info */}
            <div className="px-6 py-6">
              <span className="text-sm text-gray-500 bg-gray-100/50 p-1 pl-2 pr-2 rounded-full">
                Joined on{" "}
                {subscriptionData.startDate
                  ? new Date(subscriptionData.startDate).toLocaleDateString(
                      "en-US",
                      {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      },
                    )
                  : "Unknown"}
              </span>
              <div className="flex flex-col md:flex-row md:items-baseline gap-2 mb-2 mt-4 ml-1">
                <span className="text-2xl font-bold text-gray-900">
                  {" "}
                  {subscriptionData.name[0].toUpperCase() +
                    subscriptionData.name.slice(1)}{" "}
                </span>
                <span className="text-lg text-gray-500 font-medium">
                  {subscriptionData.interval[0].toUpperCase() +
                    subscriptionData.interval.slice(1)}
                </span>
              </div>
              <div className="flex items-start text-gray-600 mb-2 ml-1">
                <svg
                  className="w-5 h-5 mr-2"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                <span className="text-sm">
                  Next payment of ${subscriptionData.amount} is on{" "}
                  {new Date(
                    subscriptionData.nextBillingDate,
                  ).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="px-6 pb-6 space-y-3">
              <button
                type="button"
                className="w-full bg-gray-100 text-wrap text-gray-700 font-medium py-3 px-4 rounded-lg hover:bg-gray-200 transition-colors duration-200"
                onClick={openPortal}
              >
                Manage Subscription
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  } else if (NEEDS_ATTENTION.includes(status)) {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-md mx-auto">
          <div className="text-center mb-8">
            <p className="text-gray-600">
              Your subscription is {status.replace("_", " ")}. Please visit the
              portal to update your payment details.
            </p>
          </div>
          <div className="px-6 pb-6">
            <button
              type="button"
              className="w-full bg-gradient-to-r from-gray-500 to-gray-600 text-white font-semibold py-3 px-4 rounded-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed transform hover:scale-105"
              onClick={openPortal}
            >
              Manage Subscription
            </button>
          </div>
        </div>
      </div>
    );
  } else {
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-md mx-auto">
          <div className="text-center mb-8">
            <h1 className="text-3xl font-bold text-gray-900 mb-2">
              Need a bigger car?
            </h1>
            <p className="text-gray-600">
              HopIn is free to use. Subscribe to ride with bigger groups.
            </p>
          </div>

          <div className="bg-white rounded-xl shadow-lg border border-gray-200 overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-gray-500 to-gray-600 px-6 py-4">
              <h3 className="text-2xl font-bold text-white">Standard</h3>
              <div className="flex items-baseline text-white">
                <span className="text-3xl font-bold">$5.00</span>
                <span className="text-xl ml-1 opacity-90">/ month</span>
              </div>
            </div>

            {/* Features */}
            <div className="px-6 py-6">
              <ul className="space-y-3">
                <li className="flex items-start">
                  <svg
                    className="w-5 h-5 text-green-500 mt-0.5 mr-3 flex-shrink-0"
                    fill="currentColor"
                    viewBox="0 0 20 20"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <span className="text-gray-700">
                    Room for more members in the groups you own
                  </span>
                </li>
                <li className="flex items-start">
                  <svg
                    className="w-5 h-5 text-green-500 mt-0.5 mr-3 flex-shrink-0"
                    fill="currentColor"
                    viewBox="0 0 20 20"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <span className="text-gray-700">
                    Fare splitting, as soon as it launches
                  </span>
                </li>
              </ul>
            </div>

            <div className="px-6 pb-6">
              <button
                type="button"
                className="w-full bg-gradient-to-r from-gray-500 to-gray-600 text-white font-semibold py-3 px-4 rounded-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed transform hover:scale-105"
                onClick={(e) => {
                  e.preventDefault();
                  if (!user) return;
                  setLoadingStripe(true);
                  subscriptionApi
                    .createCheckoutSession("standard")
                    .then((session) => {
                      window.location.assign(session.url);
                    })
                    .catch(() => {
                      toast.error("Error occurred with subscribing");
                    })
                    .finally(() => {
                      setLoadingStripe(false);
                    });
                }}
                disabled={isLoadingStripe}
              >
                {isLoadingStripe ? (
                  <div className="flex items-center justify-center">
                    <svg
                      className="animate-spin -ml-1 mr-3 h-5 w-5 text-white"
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                    >
                      <circle
                        className="opacity-25"
                        cx="12"
                        cy="12"
                        r="10"
                        stroke="currentColor"
                        strokeWidth="4"
                      ></circle>
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                      ></path>
                    </svg>
                    Processing...
                  </div>
                ) : (
                  "Subscribe Now"
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

export default function Subscribe() {
  return (
    <div className="container mx-auto p-4 min-h-screen bg-gray-50">
      <SubscriptionDetail />
    </div>
  );
}
