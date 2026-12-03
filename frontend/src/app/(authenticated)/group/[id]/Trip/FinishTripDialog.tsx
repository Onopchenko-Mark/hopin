"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { twMerge } from "tailwind-merge";
import Button from "@/components/buttons/Button";
import Dialog from "@/components/Dialog";
import { confirmDialog } from "@/lib/confirm";
import TripBreakdown from "@/components/trips/TripBreakdown";
import { MemberChip } from "@/components/trips/TripParts";
import { inputStyles } from "@/components/inputs/BaseInput";
import { tripApi } from "@/lib/apis/tripAPI";
import {
  FinishTripForm,
  MAX_EXTRAS,
  validateFinishTrip,
} from "@/lib/finishTripForm";
import { formatCents } from "@/lib/money";
import { openAccount } from "@/lib/accountModal";
import { ActiveTrip, Trip, TripPreview } from "@/types/trip";

const PREVIEW_DELAY_MS = 400;

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

// A labelled input whose error shows below it
const Field = ({
  label,
  error,
  className,
  ...props
}: React.ComponentProps<"input"> & {
  label: string;
  error?: string;
}) => {
  const id = useId();
  return (
    <div className={`flex flex-col gap-1 ${className ?? ""}`}>
      <label htmlFor={id} className="label font-semibold">
        {label}
      </label>
      <input
        id={id}
        className={twMerge(inputStyles, "py-2", error && "outline-red-600")}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : undefined}
        {...props}
      />
      {error && (
        <p id={`${id}-error`} className="text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
};

// What each participant owes under the current inputs, from the backend
const Preview = ({
  trip,
  removedIds,
  state,
}: {
  trip: ActiveTrip;
  removedIds: string[];
  state: { preview?: TripPreview; error?: string; loading: boolean };
}) => {
  const { preview, error, loading } = state;
  const shareOf = (id: string) =>
    preview?.shares.find((s) => s.participantId === id)?.amountCents ?? 0;
  return (
    <section
      aria-labelledby="preview-title"
      aria-busy={loading}
      className="flex flex-col gap-2 p-3 rounded-lg bg-gray-100"
    >
      <h3 id="preview-title" className="text-base font-semibold text-gray-800">
        Shares {loading && <span className="label">(updating...)</span>}
      </h3>
      {error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : !preview ? (
        <p className="label">Fill in valid costs to see each share.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {trip.participants.map((p) => (
              <li key={p.id} className="flex justify-between gap-2 text-sm">
                <MemberChip name={p.name} color={p.color} />
                <span>
                  {p.isDriver
                    ? `Driver covers ${formatCents(preview.driverCents)}`
                    : removedIds.includes(p.id)
                      ? "Did not come"
                      : formatCents(shareOf(p.id))}
                </span>
              </li>
            ))}
          </ul>
          <p
            className="flex justify-between text-sm font-semibold"
            aria-live="polite"
          >
            <span>Total</span>
            <span>
              {formatCents(preview.totalCents)}
              {preview.totalCents !== preview.computedTotalCents &&
                ` (computed ${formatCents(preview.computedTotalCents)})`}
            </span>
          </p>
        </>
      )}
    </section>
  );
};

// The driver ends the trip with its costs: fuel, extras such as tolls, who
// did not come and optionally a total to scale the shares to. The shares are
// previewed as the form changes; once finished the dialog shows the trip.
export default function FinishTripDialog({
  groupId,
  trip,
  onClose,
}: {
  groupId: string;
  trip: ActiveTrip;
  onClose: () => void;
}) {
  const [form, setForm] = useState<FinishTripForm>({
    gasPrice: "",
    fuelEfficiency: "",
    extras: [],
    removedIds: [],
    override: "",
  });
  const [nextKey, setNextKey] = useState(0);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [finished, setFinished] = useState<Trip | null>(null);
  const [previewState, setPreviewState] = useState<{
    preview?: TripPreview;
    error?: string;
    loading: boolean;
  }>({ loading: false });

  // Only riders still on the trip: a change of route may take one off it
  const removedIds = form.removedIds.filter((id) =>
    trip.participants.some((p) => p.id === id && !p.isDriver),
  );
  const { errors, body } = validateFinishTrip({ ...form, removedIds });
  const shown = (key: string) =>
    submitted || touched.has(key) ? errors[key] : undefined;
  const touch = (key: string) => () =>
    setTouched((prev) => new Set(prev).add(key));
  // Every change the driver makes goes through set, so Escape asks first
  // once there is one (the prefilled defaults do not count)
  const edited = useRef(false);
  const set = (patch: Partial<FinishTripForm>) => {
    edited.current = true;
    setForm((prev) => ({ ...prev, ...patch }));
  };

  // The driver's fuel efficiency and last gas price, unless already typed
  useEffect(() => {
    tripApi
      .defaults()
      .then(({ gasPrice, fuelEfficiency }) =>
        setForm((prev) => ({
          ...prev,
          gasPrice: prev.gasPrice || (gasPrice?.toString() ?? ""),
          fuelEfficiency:
            prev.fuelEfficiency || (fuelEfficiency?.toString() ?? ""),
        })),
      )
      .catch(() => {});
  }, []);

  // Previews the split once the inputs have been still for a moment
  const bodyKey = body && !finished ? JSON.stringify(body) : null;
  useEffect(() => {
    if (!bodyKey) {
      setPreviewState({ loading: false });
      return;
    }
    let stale = false;
    setPreviewState((prev) => ({ ...prev, loading: true }));
    const timer = setTimeout(async () => {
      try {
        const preview = await tripApi.preview(groupId, JSON.parse(bodyKey));
        if (!stale) setPreviewState({ preview, loading: false });
      } catch (error) {
        if (!stale) {
          setPreviewState({
            error: errorMessage(error, "Could not preview the shares."),
            loading: false,
          });
        }
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [bodyKey, groupId]);

  // The form and its focused button go away once the trip is finished: the
  // result's title takes focus, so it is announced
  const finishedTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (finished) finishedTitle.current?.focus();
  }, [finished]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setSubmitError(null);
    if (!body) {
      // The first field in error, once its message shows
      const form = e.currentTarget as HTMLFormElement;
      setTimeout(() =>
        form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );
      return;
    }
    setSaving(true);
    try {
      const result = await tripApi.finish(groupId, body);
      // The trip_finished event ends the trip in the group
      setFinished(result);
    } catch (error) {
      setSubmitError(errorMessage(error, "Could not finish the trip."));
    } finally {
      setSaving(false);
    }
  };

  const addExtra = () => {
    set({ extras: [...form.extras, { key: nextKey, label: "", amount: "" }] });
    setNextKey((k) => k + 1);
  };
  // The focused remove button goes with its row: focus moves to the row
  // after it, else the one before, else "Add extra"
  const labelRefs = useRef(new Map<number, HTMLInputElement>());
  const addRef = useRef<HTMLButtonElement>(null);
  const focusAfterRemove = useRef<number | "add" | null>(null);
  const removeExtra = (i: number) => {
    const target = form.extras[i + 1] ?? form.extras[i - 1];
    focusAfterRemove.current = target ? target.key : "add";
    set({ extras: form.extras.filter((_, j) => j !== i) });
  };
  useEffect(() => {
    const target = focusAfterRemove.current;
    if (target === null) return;
    focusAfterRemove.current = null;
    (target === "add"
      ? addRef.current
      : labelRefs.current.get(target)
    )?.focus();
  }, [form.extras]);
  const updateExtra = (
    key: number,
    patch: { label?: string; amount?: string },
  ) =>
    set({
      extras: form.extras.map((x) => (x.key === key ? { ...x, ...patch } : x)),
    });
  const toggleRemoved = (id: string, came: boolean) =>
    set({
      removedIds: came
        ? removedIds.filter((r) => r !== id)
        : [...removedIds, id],
    });

  // Escape and Back both ask before throwing away the driver's edits
  const mayClose = () =>
    !!finished ||
    !edited.current ||
    confirmDialog({
      title: "Discard this trip's costs?",
      message: "The costs you entered are not saved until you finish the trip.",
      confirmText: "Discard",
      cancelText: "Keep editing",
      danger: true,
    });

  return (
    <Dialog
      labelledBy="finish-trip-title"
      onClose={onClose}
      mayClose={mayClose}
      className="w-[calc(100%-2rem)] max-w-2xl max-h-[90dvh] overflow-y-auto p-4 md:p-6"
    >
      {finished ? (
        <div className="flex flex-col gap-4">
          <h2
            id="finish-trip-title"
            ref={finishedTitle}
            tabIndex={-1}
            className="text-2xl font-semibold outline-none"
          >
            Trip finished
          </h2>
          <p className="text-gray-700">
            Everyone on the trip can now see what they owe in their trips.
          </p>
          <TripBreakdown trip={finished} />
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              text="Open in trips"
              variant="outline"
              onClick={() => {
                onClose();
                openAccount("trips", finished.id);
              }}
            />
            <Button text="Done" onClick={onClose} />
          </div>
        </div>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <h2 id="finish-trip-title" className="text-2xl font-semibold">
            Finish trip
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field
              label="Gas price ($/L)"
              inputMode="decimal"
              placeholder="1.559"
              value={form.gasPrice}
              error={shown("gasPrice")}
              onChange={(e) => set({ gasPrice: e.target.value })}
              onBlur={touch("gasPrice")}
            />
            <Field
              label="Fuel efficiency (L/100km)"
              inputMode="decimal"
              placeholder="7.8"
              value={form.fuelEfficiency}
              error={shown("fuelEfficiency")}
              onChange={(e) => set({ fuelEfficiency: e.target.value })}
              onBlur={touch("fuelEfficiency")}
            />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="label font-semibold mb-2">
              Extras, split by everyone who came
            </legend>
            {form.extras.length === 0 && (
              <p className="label">No tolls, parking or other costs.</p>
            )}
            {form.extras.map((x, i) => (
              <div key={x.key} className="flex items-start gap-2">
                {/* Mounts only when added, so focus moves to the new row */}
                <Field
                  label={`Extra ${i + 1}`}
                  autoFocus
                  ref={(el) => {
                    if (el) labelRefs.current.set(x.key, el);
                    return () => {
                      labelRefs.current.delete(x.key);
                    };
                  }}
                  placeholder="Toll"
                  maxLength={60}
                  className="flex-1"
                  value={x.label}
                  error={shown(`extra-${x.key}-label`)}
                  onChange={(e) =>
                    updateExtra(x.key, { label: e.target.value })
                  }
                  onBlur={touch(`extra-${x.key}-label`)}
                />
                <Field
                  label={`Amount ${i + 1} ($)`}
                  inputMode="decimal"
                  placeholder="4.50"
                  className="w-28"
                  value={x.amount}
                  error={shown(`extra-${x.key}-amount`)}
                  onChange={(e) =>
                    updateExtra(x.key, { amount: e.target.value })
                  }
                  onBlur={touch(`extra-${x.key}-amount`)}
                />
                <button
                  type="button"
                  aria-label={`Remove extra ${i + 1}`}
                  className="mt-7 p-2 rounded-lg text-gray-700 hover:bg-gray-100"
                  onClick={() => removeExtra(i)}
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>
            ))}
            {form.extras.length < MAX_EXTRAS && (
              <Button
                type="button"
                ref={addRef}
                text="Add extra"
                variant="ghost"
                Icon={Plus}
                className="self-start px-3 py-1.5 text-base shadow-none"
                onClick={addExtra}
              />
            )}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="label font-semibold mb-2">Who came</legend>
            {trip.participants.map((p) => (
              <label key={p.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="w-4 h-4 accent-orange-600"
                  checked={p.isDriver || !removedIds.includes(p.id)}
                  disabled={p.isDriver}
                  onChange={(e) => toggleRemoved(p.id, e.target.checked)}
                />
                <MemberChip name={p.name} color={p.color} />
                {p.isDriver && <span className="label">driver</span>}
              </label>
            ))}
          </fieldset>

          <Field
            label="Total override ($, optional)"
            inputMode="decimal"
            placeholder="Computed from the above"
            className="sm:w-1/2"
            value={form.override}
            error={shown("override")}
            onChange={(e) => set({ override: e.target.value })}
            onBlur={touch("override")}
          />

          <Preview trip={trip} removedIds={removedIds} state={previewState} />

          {submitError && (
            <p role="alert" className="text-sm text-red-700">
              {submitError}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              type="button"
              text="Back"
              variant="outline"
              onClick={async () => (await mayClose()) && onClose()}
            />
            <Button
              type="submit"
              text={saving ? "Finishing..." : "Finish trip"}
              disabled={saving}
            />
          </div>
        </form>
      )}
    </Dialog>
  );
}
