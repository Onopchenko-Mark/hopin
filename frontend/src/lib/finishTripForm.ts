import { FinishTripBody } from "@/types/trip";
import { formatCents, parseDollars } from "./money";

// The finish trip form as typed. Amounts are in dollars.
export type FinishTripForm = {
  gasPrice: string;
  fuelEfficiency: string;
  extras: { key: number; label: string; amount: string }[];
  removedIds: string[];
  override: string;
};

// The same limits as the API
export const MAX_EXTRAS = 10;
const MAX_EXTRA_CENTS = 100_000;
const MAX_TOTAL_CENTS = 1_000_000;

// A non-negative number with at most `places` decimals, up to max
const parseDecimal = (text: string, places: number, max: number) => {
  const pattern = new RegExp(
    `^(\\d+(\\.\\d{0,${places}})?|\\.\\d{1,${places}})$`,
  );
  const value = Number(text.trim());
  return pattern.test(text.trim()) && value <= max ? value : null;
};

// Field errors keyed "gasPrice", "fuelEfficiency", "override",
// "extra-<key>-label" and "extra-<key>-amount". The body is set when there
// are none.
export const validateFinishTrip = (form: FinishTripForm) => {
  const errors: Record<string, string> = {};
  const gasPrice = parseDecimal(form.gasPrice, 3, 10);
  if (gasPrice == null) {
    errors.gasPrice = "Enter the price per litre, up to $10 and 3 decimals";
  }
  const fuelEfficiency = parseDecimal(form.fuelEfficiency, 2, 100);
  if (fuelEfficiency == null) {
    errors.fuelEfficiency = "Enter litres per 100 km, up to 100 and 2 decimals";
  }
  const extras = form.extras.map(({ key, label, amount }) => {
    const amountCents = parseDollars(amount);
    if (!label.trim()) errors[`extra-${key}-label`] = "Name this cost";
    else if (label.trim().length > 60) {
      errors[`extra-${key}-label`] = "At most 60 characters";
    }
    if (!amountCents || amountCents > MAX_EXTRA_CENTS) {
      errors[`extra-${key}-amount`] =
        `Enter an amount from $0.01 to ${formatCents(MAX_EXTRA_CENTS)}`;
    }
    return { label: label.trim(), amountCents: amountCents ?? 0 };
  });
  let overrideTotalCents: number | null = null;
  if (form.override.trim()) {
    overrideTotalCents = parseDollars(form.override);
    if (overrideTotalCents == null || overrideTotalCents > MAX_TOTAL_CENTS) {
      errors.override = `Enter a total up to ${formatCents(MAX_TOTAL_CENTS)}, or leave it empty`;
    }
  }
  if (Object.keys(errors).length > 0) return { errors };
  const body: FinishTripBody = {
    gasPrice: gasPrice!,
    fuelEfficiency: fuelEfficiency!,
    extras,
    removeParticipantIds: form.removedIds,
    overrideTotalCents,
  };
  return { errors, body };
};
