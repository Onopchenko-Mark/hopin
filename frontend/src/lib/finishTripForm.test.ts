import { describe, expect, test } from "vitest";
import { FinishTripForm, validateFinishTrip } from "./finishTripForm";

const form = (patch: Partial<FinishTripForm> = {}): FinishTripForm => ({
  gasPrice: "1.559",
  fuelEfficiency: "7.8",
  extras: [],
  removedIds: [],
  override: "",
  ...patch,
});

describe("validateFinishTrip", () => {
  test("turns the typed form into the API's body", () => {
    const { errors, body } = validateFinishTrip(
      form({
        extras: [{ key: 0, label: " Toll ", amount: "4.5" }],
        removedIds: ["p2"],
        override: "$20",
      }),
    );
    expect(errors).toEqual({});
    expect(body).toEqual({
      gasPrice: 1.559,
      fuelEfficiency: 7.8,
      extras: [{ label: "Toll", amountCents: 450 }],
      removeParticipantIds: ["p2"],
      overrideTotalCents: 2000,
    });
  });

  test("an empty override means none", () => {
    expect(validateFinishTrip(form()).body?.overrideTotalCents).toBeNull();
  });

  test("checks every field against the API's limits", () => {
    const { errors, body } = validateFinishTrip(
      form({
        gasPrice: "1.5555",
        fuelEfficiency: "101",
        extras: [
          { key: 3, label: "", amount: "0" },
          { key: 4, label: "x".repeat(61), amount: "1000.01" },
        ],
        override: "abc",
      }),
    );
    expect(body).toBeUndefined();
    expect(Object.keys(errors).sort()).toEqual([
      "extra-3-amount",
      "extra-3-label",
      "extra-4-amount",
      "extra-4-label",
      "fuelEfficiency",
      "gasPrice",
      "override",
    ]);
  });

  test("requires the fuel inputs", () => {
    const { errors } = validateFinishTrip(
      form({ gasPrice: "", fuelEfficiency: " " }),
    );
    expect(errors.gasPrice).toBeTruthy();
    expect(errors.fuelEfficiency).toBeTruthy();
  });

  test("accepts zero and the limits themselves", () => {
    const { body } = validateFinishTrip(
      form({
        gasPrice: "10",
        fuelEfficiency: "0",
        extras: [{ key: 0, label: "Parking", amount: "1000" }],
        override: "0",
      }),
    );
    expect(body).toMatchObject({
      gasPrice: 10,
      fuelEfficiency: 0,
      extras: [{ label: "Parking", amountCents: 100_000 }],
      overrideTotalCents: 0,
    });
  });
});
