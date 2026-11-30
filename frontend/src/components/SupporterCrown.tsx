import { CROWN } from "@/lib/crown";

// Shown next to the name of a user who has donated
export default function SupporterCrown({
  className = "w-4 h-4",
}: {
  className?: string;
}) {
  return (
    <svg
      role="img"
      aria-label={CROWN.label}
      viewBox={CROWN.viewBox}
      className={`shrink-0 ${className}`}
      fill={CROWN.fill}
      stroke={CROWN.stroke}
      strokeWidth={1.5}
      strokeLinejoin="round"
    >
      <title>{CROWN.label}</title>
      {CROWN.paths.map((d) => (
        <path key={d} d={d} />
      ))}
      {CROWN.jewels.map(([cx, cy]) => (
        <circle key={cx} cx={cx} cy={cy} r={1.75} />
      ))}
    </svg>
  );
}
