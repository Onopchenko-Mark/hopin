import { formatDate } from "@/components/trips/TripParts";
import { formatCents } from "@/lib/money";
import { Participant, ShareStatus, ShareUpdate } from "@/types/trip";

export type ShareAction = {
  label: string;
  ariaLabel: string;
  status: ShareStatus;
  variant: "solid" | "outline";
};

// What the viewer may do with a participant's share. The driver settles any
// share: confirms it at any time, declines a rider's mark and may undo a
// confirmation. The rider may mark theirs paid, an optional heads-up to the
// driver, and undo that until it is confirmed. Each aria-label starts with
// its button's text, so voice control finds the button by what it shows.
export const shareActions = (
  p: Participant,
  userId: string | undefined,
  isDriver: boolean,
): ShareAction[] => {
  const status = p.share?.status;
  if (!status || !userId) return [];
  const action = (
    label: string,
    ariaLabel: string,
    to: ShareStatus,
    variant: ShareAction["variant"] = "outline",
  ) => ({ label, ariaLabel, status: to, variant });
  if (isDriver) {
    if (status === "confirmed") {
      return [action("Undo", `Undo confirming ${p.name}'s share`, "unpaid")];
    }
    const confirm = action(
      "Confirm paid",
      `Confirm paid for ${p.name}`,
      "confirmed",
      "solid",
    );
    return status === "unpaid"
      ? [confirm]
      : [confirm, action("Decline", `Decline ${p.name}'s mark`, "unpaid")];
  }
  if (p.userId !== userId) return [];
  if (status === "unpaid") {
    return [
      action(
        "Mark as paid",
        "Mark as paid for your share",
        "marked_paid",
        "solid",
      ),
    ];
  }
  return status === "marked_paid"
    ? [action("Undo", "Undo marking your share paid", "unpaid")]
    : [];
};

// The notice a share's change gives this user, if any. A share_updated event
// reaches only the share's rider and the trip's driver; only the rider marks
// a share paid and only the driver confirms it. So the driver hears of the
// rider's mark and the rider of the driver's confirmation, and nobody of
// their own change.
export const shareNotice = (
  { finishedAt, share: p }: ShareUpdate,
  userId: string | undefined,
) => {
  if (!p.share || !userId) return null;
  const share = `${formatCents(p.share.amountCents)} share for the trip of ${formatDate(finishedAt)}`;
  if (p.share.status === "marked_paid" && p.userId !== userId) {
    return `${p.name} marked their ${share} as paid.`;
  }
  if (p.share.status === "confirmed" && p.userId === userId) {
    return `The driver confirmed your ${share} as paid.`;
  }
  return null;
};
