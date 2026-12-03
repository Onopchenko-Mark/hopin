import { twMerge } from "tailwind-merge";
import { ShareStatus } from "@/types/trip";

export const formatKm = (meters: number) => `${(meters / 1000).toFixed(1)} km`;

// The nearest minute, at least 1 for any time at all
export const formatMinutes = (seconds: number) =>
  `${seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 0} min`;

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("en-CA", {
    dateStyle: "medium",
    timeStyle: "short",
  });

// A participant in their member color; a deleted account has none. A long
// name is cut short, with the full one on hover.
export const MemberChip = ({
  name,
  color,
  className,
}: {
  name: string;
  color: string | null;
  className?: string;
}) => (
  <span
    title={name}
    className={twMerge(
      "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-sm text-gray-800 whitespace-nowrap",
      className,
    )}
    style={{
      borderColor: color ?? "var(--color-gray-300)",
      backgroundColor: color
        ? `color-mix(in srgb, ${color} 10%, transparent)`
        : "var(--color-gray-100)",
    }}
  >
    <span
      aria-hidden
      className="w-2.5 h-2.5 rounded-full shrink-0"
      style={{ backgroundColor: color ?? "var(--color-gray-400)" }}
    />
    <span className="truncate">{name}</span>
  </span>
);

const statusStyles: Record<ShareStatus, [string, string]> = {
  unpaid: ["Unpaid", "bg-red-50 text-red-800 border-red-200"],
  marked_paid: [
    "Marked paid by rider",
    "bg-amber-50 text-amber-900 border-amber-300",
  ],
  confirmed: ["Paid", "bg-green-50 text-green-800 border-green-200"],
};

export const ShareStatusBadge = ({ status }: { status: ShareStatus }) => {
  const [label, style] = statusStyles[status];
  return (
    <span
      className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${style}`}
    >
      {label}
    </span>
  );
};
