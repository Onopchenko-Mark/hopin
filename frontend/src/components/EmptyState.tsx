// A dashed road from a start point to a pin: the picture for every empty
// state, in the brand orange
const RouteDoodle = () => (
  <svg viewBox="0 0 160 112" aria-hidden className="w-36 h-auto" fill="none">
    <ellipse cx="80" cy="62" rx="76" ry="46" className="fill-orange-100" />
    <path
      d="M34 86 C 62 88, 50 54, 80 58 S 110 66, 118 46"
      className="stroke-orange-300"
      strokeWidth="5"
      strokeLinecap="round"
      strokeDasharray="1 11"
    />
    <circle
      cx="34"
      cy="86"
      r="8"
      className="fill-surface stroke-orange-600"
      strokeWidth="4"
    />
    <path
      d="M122 12a14 14 0 0 1 14 14c0 11-14 24-14 24s-14-13-14-24a14 14 0 0 1 14-14z"
      className="fill-orange-600"
    />
    <circle cx="122" cy="26" r="5" className="fill-surface" />
  </svg>
);

// Heading defaults to h2, for a page under its h1; pass h3 under a dialog's
// h2
export default function EmptyState({
  title,
  children,
  action,
  Heading = "h2",
}: React.PropsWithChildren<{
  title: string;
  action?: React.ReactNode;
  Heading?: "h2" | "h3";
}>) {
  return (
    <div className="flex flex-col items-center text-center gap-2 px-4 py-8">
      <RouteDoodle />
      <Heading className="mt-2 font-heading text-lg font-semibold tracking-tight text-gray-900">
        {title}
      </Heading>
      <p className="font-body text-base text-gray-600 max-w-xs">{children}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
