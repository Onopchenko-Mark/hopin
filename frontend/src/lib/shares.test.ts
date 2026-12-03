import { describe, expect, test } from "vitest";
import { formatDate } from "@/components/trips/TripParts";
import type { Participant, ShareStatus } from "@/types/trip";
import { shareActions, shareNotice } from "./shares";

const ben = (status: ShareStatus | null, userId: string | null = "ben") => ({
  id: "p-ben",
  isDriver: false,
  removed: false,
  userId,
  name: userId ? "Ben" : "Deleted user",
  avatar: null,
  color: null,
  share: status && { amountCents: 185, status },
});

// [label, status it sets] for each button
const buttons = (p: Participant, userId: string, isDriver: boolean) =>
  shareActions(p, userId, isDriver).map((a) => [a.label, a.status]);

describe("shareActions", () => {
  test("the driver confirms any unconfirmed share, declines a mark and undoes a confirmation", () => {
    expect(buttons(ben("unpaid"), "dana", true)).toEqual([
      ["Confirm paid", "confirmed"],
    ]);
    expect(buttons(ben("marked_paid"), "dana", true)).toEqual([
      ["Confirm paid", "confirmed"],
      ["Decline", "unpaid"],
    ]);
    expect(buttons(ben("confirmed"), "dana", true)).toEqual([
      ["Undo", "unpaid"],
    ]);
    // Including a deleted rider's
    expect(buttons(ben("unpaid", null), "dana", true)).toEqual([
      ["Confirm paid", "confirmed"],
    ]);
    expect(shareActions(ben("unpaid"), "dana", true)[0].ariaLabel).toBe(
      "Confirm paid for Ben",
    );
  });

  test("the rider marks their share paid and undoes that until it is confirmed", () => {
    expect(buttons(ben("unpaid"), "ben", false)).toEqual([
      ["Mark as paid", "marked_paid"],
    ]);
    expect(buttons(ben("marked_paid"), "ben", false)).toEqual([
      ["Undo", "unpaid"],
    ]);
    expect(buttons(ben("confirmed"), "ben", false)).toEqual([]);
    expect(shareActions(ben("unpaid"), "ben", false)[0].ariaLabel).toBe(
      "Mark as paid for your share",
    );
  });

  test("every aria-label starts with the button's text", () => {
    const statuses: ShareStatus[] = ["unpaid", "marked_paid", "confirmed"];
    for (const status of statuses) {
      for (const p of [ben(status), ben(status, null)]) {
        for (const [userId, isDriver] of [
          ["dana", true],
          ["ben", false],
        ] as const) {
          for (const a of shareActions(p, userId, isDriver)) {
            expect(a.ariaLabel.startsWith(a.label)).toBe(true);
          }
        }
      }
    }
  });

  test("nobody acts on another rider's share or on no share", () => {
    expect(buttons(ben("unpaid"), "cal", false)).toEqual([]);
    expect(buttons(ben(null), "dana", true)).toEqual([]);
  });
});

describe("shareNotice", () => {
  const update = (status: ShareStatus) => ({
    tripId: "T",
    finishedAt: "2026-11-30T12:00:00Z",
    share: ben(status),
  });

  test("the driver hears of a rider's mark, the rider of the confirmation", () => {
    const date = formatDate("2026-11-30T12:00:00Z");
    expect(shareNotice(update("marked_paid"), "dana")).toBe(
      `Ben marked their $1.85 share for the trip of ${date} as paid.`,
    );
    expect(shareNotice(update("confirmed"), "ben")).toBe(
      `The driver confirmed your $1.85 share for the trip of ${date} as paid.`,
    );
  });

  test("nobody hears of their own change or of an undo", () => {
    expect(shareNotice(update("marked_paid"), "ben")).toBeNull();
    expect(shareNotice(update("confirmed"), "dana")).toBeNull();
    expect(shareNotice(update("unpaid"), "ben")).toBeNull();
    expect(shareNotice(update("unpaid"), "dana")).toBeNull();
  });
});
