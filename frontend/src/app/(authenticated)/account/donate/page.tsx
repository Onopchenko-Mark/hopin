"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import Button from "@/components/buttons/Button";
import SupporterCrown from "@/components/SupporterCrown";
import { authApi } from "@/lib/apis/authAPI";
import { DonationOptions, donationApi } from "@/lib/apis/donationAPI";
import { useUserStore } from "@/stores/UserStore";

// Back from Stripe Checkout (?donation=success) the crown only appears once
// Stripe's webhook has reached the backend, so the page asks again every
// POLL_MS for up to POLL_TIMEOUT_MS
const POLL_MS = 2000;
const POLL_TIMEOUT_MS = 30_000;

const TEST_MODE_NOTE =
  "Demo: Stripe is in test mode, so no real money moves. Use card 4242 4242 4242 4242 with any future expiry date and any CVC.";

// 300 cents in CAD is "$3", 250 would be "$2.50"
const formatAmount = (cents: number, currency: string) => {
  const digits = cents % 100 ? 2 : 0;
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: currency.toUpperCase(),
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(cents / 100);
};

// "success", "canceled" or null: where Stripe sent the user back from.
// Read after mounting, as the server render has no URL to read it from.
const useCheckoutResult = () => {
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    setResult(new URLSearchParams(window.location.search).get("donation"));
  }, []);
  return result;
};

// After a donation, re-reads the user until the webhook has made them a
// supporter. Resolves the wait as "done" or, after the timeout, "late".
const useSupporterWait = (active: boolean) => {
  const [state, setState] = useState<"waiting" | "done" | "late">("waiting");
  useEffect(() => {
    if (!active) return;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const check = async () => {
      try {
        const fresh = await authApi.getCurrentUser();
        if (cancelled) return;
        const { user, setUser } = useUserStore.getState();
        setUser({ ...user, ...fresh });
        if (fresh.isSupporter) return setState("done");
      } catch {
        // A failed read is tried again like an unconfirmed one
      }
      if (cancelled) return;
      if (Date.now() - started >= POLL_TIMEOUT_MS) return setState("late");
      timer = setTimeout(check, POLL_MS);
    };
    check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active]);
  return state;
};

const Notice = ({
  tone,
  children,
}: {
  tone: "success" | "neutral";
  children: React.ReactNode;
}) => (
  <div
    role="status"
    className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm ${
      tone === "success"
        ? "border-green-200 bg-green-50 text-green-900"
        : "border-gray-200 bg-white text-gray-700"
    }`}
  >
    {children}
  </div>
);

const ThankYou = () => {
  const wait = useSupporterWait(true);
  return (
    <Notice tone="success">
      {wait === "done" && <SupporterCrown className="w-6 h-6" />}
      <p>
        <strong>Thank you for your donation!</strong>{" "}
        {wait === "done"
          ? "Your crown is on."
          : wait === "waiting"
            ? "Your crown appears as soon as Stripe confirms the payment..."
            : "Stripe has not confirmed the payment yet. Your crown appears once it does; reload this page to check."}
      </p>
    </Notice>
  );
};

function DonatePanel() {
  const isSupporter = useUserStore((s) => s.user?.isSupporter);
  const result = useCheckoutResult();
  const [options, setOptions] = useState<DonationOptions | null>(null);
  const [failed, setFailed] = useState(false);
  const [amount, setAmount] = useState<number>();
  const [redirecting, setRedirecting] = useState(false);

  useEffect(() => {
    donationApi
      .getOptions()
      .then((loaded) => {
        setOptions(loaded);
        // The middle amount is preselected
        setAmount(loaded.amounts[Math.floor(loaded.amounts.length / 2)]);
      })
      .catch(() => setFailed(true));
  }, []);

  const donate = async () => {
    if (!amount) return;
    setRedirecting(true);
    try {
      const { url } = await donationApi.createCheckout(amount);
      window.location.assign(url);
    } catch (error) {
      console.error("Failed to start the donation:", error);
      toast.error("Could not open Stripe. Please try again.");
      setRedirecting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto flex flex-col gap-4">
      {result === "success" && <ThankYou />}
      {result === "canceled" && (
        <Notice tone="neutral">
          <p>Donation canceled. Nothing was charged.</p>
        </Notice>
      )}

      <section className="bg-white rounded-xl shadow-md border border-gray-200 p-6 flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-bold text-gray-900">Support HopIn</h1>
          <p className="text-gray-600">
            HopIn is free, and every feature works the same for everyone. If you
            would like to chip in toward hosting and maps, you can make a
            one-time donation.
          </p>
        </div>

        <ul className="flex flex-col gap-3 text-sm text-gray-700">
          <li>
            <strong>This is a donation, not a purchase.</strong> It unlocks no
            features.
          </li>
          <li className="flex items-start gap-2">
            <SupporterCrown className="w-5 h-5 mt-px" />
            <span>
              As a thank-you, a crown appears next to your name on the map, in
              your group&apos;s member list and on your account.
            </span>
          </li>
          <li>One payment only. Nothing renews.</li>
        </ul>

        {isSupporter && result !== "success" && (
          <p className="text-sm text-gray-700">
            You are already a supporter. Thank you! Donating again is welcome
            but changes nothing.
          </p>
        )}

        {options?.testMode && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {TEST_MODE_NOTE}
          </p>
        )}

        {failed ? (
          <p className="text-sm text-gray-700">
            Donations are unavailable right now. Please try again later.
          </p>
        ) : !options ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="label mb-2">
                Amount ({options.currency.toUpperCase()})
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {options.amounts.map((cents) => (
                  <label
                    key={cents}
                    className="cursor-pointer rounded-lg border border-gray-200 py-3 text-center text-lg font-semibold text-gray-800 hover:border-orange-500 has-checked:border-orange-600 has-checked:bg-orange-100 has-checked:text-orange-800 has-focus-visible:outline-2 has-focus-visible:outline-orange-600"
                  >
                    <input
                      type="radio"
                      name="amount"
                      value={cents}
                      checked={amount === cents}
                      onChange={() => setAmount(cents)}
                      className="sr-only"
                    />
                    {formatAmount(cents, options.currency)}
                  </label>
                ))}
              </div>
            </fieldset>
            <Button
              text={
                redirecting
                  ? "Opening Stripe..."
                  : `Donate ${amount ? formatAmount(amount, options.currency) : ""}`
              }
              onClick={donate}
              disabled={!amount || redirecting}
              className="w-full disabled:opacity-60 disabled:cursor-not-allowed"
            />
            <p className="label-sm text-center text-gray-500">
              Payments are handled by Stripe; HopIn never sees your card.
            </p>
          </>
        )}
      </section>
    </div>
  );
}

export default function Donate() {
  return (
    <div className="container mx-auto p-4 min-h-screen bg-gray-50">
      <DonatePanel />
    </div>
  );
}
