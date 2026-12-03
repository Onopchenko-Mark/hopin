import { formatCents, formatPricePerLitre } from "@/lib/money";
import { Participant, Trip } from "@/types/trip";
import { MemberChip, ShareStatusBadge, formatKm } from "./TripParts";

const heading = "text-lg font-semibold tracking-tighter text-gray-800";
const cell = "px-2 sm:px-3 py-2 align-top";
// Phones show the distance under the stops instead of in its own column
const wide = "hidden sm:table-cell";

// A finished trip: what each leg cost and who shared it, the extras, the
// totals and every share. actions renders the buttons for a share, and
// sharesNote explains them. Heading sits one level below the title above it.
export default function TripBreakdown({
  trip,
  actions,
  sharesNote,
  Heading = "h3",
}: {
  trip: Trip;
  actions?: (participant: Participant) => React.ReactNode;
  sharesNote?: React.ReactNode;
  Heading?: "h3" | "h4";
}) {
  const byId = new Map(trip.participants.map((p) => [p.id, p]));
  const overridden = trip.totalCents !== trip.computedTotalCents;

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <Heading className={heading}>Legs</Heading>
        <p className="label">
          Fuel at {formatPricePerLitre(trip.gasPrice ?? 0)}/L and{" "}
          {trip.fuelEfficiency} L/100km. Each leg is shared by everyone aboard,
          the driver included.
          {overridden &&
            ` The driver set the total to ${formatCents(trip.totalCents ?? 0)} instead of the computed ${formatCents(trip.computedTotalCents ?? 0)}, so these are the costs before that and every share below is scaled to match.`}
        </p>
        {/* Focusable so the table can be scrolled sideways by keyboard */}
        <div
          tabIndex={0}
          className="overflow-x-auto rounded-lg border border-gray-200 focus-visible:outline-2 focus-visible:outline-orange-500"
        >
          <table className="w-full text-sm text-left">
            <caption className="sr-only">
              {overridden
                ? "Legs of the trip, costs before the driver's total"
                : "Legs of the trip"}
            </caption>
            <thead className="bg-gray-100 text-gray-700">
              <tr>
                <th scope="col" className={cell}>
                  From / to
                </th>
                <th scope="col" className={`${cell} ${wide} text-right`}>
                  Distance
                </th>
                <th scope="col" className={cell}>
                  Aboard
                </th>
                <th scope="col" className={`${cell} text-right`}>
                  Cost
                </th>
                <th scope="col" className={`${cell} text-right`}>
                  Each
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {trip.legs.map((leg, i) => {
                const aboard = leg.aboard ?? [];
                const cost = leg.costCents ?? 0;
                return (
                  <tr key={i}>
                    <td className={`${cell} sm:min-w-40`}>
                      <div className="text-gray-800">{leg.from}</div>
                      <div className="text-gray-600">to {leg.to}</div>
                      <div className="text-gray-600 sm:hidden">
                        {formatKm(leg.meters)}
                      </div>
                    </td>
                    <td
                      className={`${cell} ${wide} text-right whitespace-nowrap`}
                    >
                      {formatKm(leg.meters)}
                    </td>
                    <td className={cell}>
                      <div className="flex flex-wrap gap-1">
                        {aboard.map((id) => {
                          const p = byId.get(id);
                          return (
                            p && (
                              <MemberChip
                                key={id}
                                name={p.name}
                                color={p.color}
                              />
                            )
                          );
                        })}
                      </div>
                    </td>
                    <td className={`${cell} text-right`}>
                      {formatCents(cost)}
                    </td>
                    <td className={`${cell} text-right`}>
                      {aboard.length > 0 &&
                        formatCents(Math.round(cost / aboard.length))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {trip.extras && trip.extras.length > 0 && (
        <section className="flex flex-col gap-2">
          <Heading className={heading}>Extras</Heading>
          <p className="label">Split by everyone who came.</p>
          <ul className="flex flex-col divide-y divide-gray-200 rounded-lg border border-gray-200 text-sm">
            {trip.extras.map((extra, i) => (
              <li key={i} className="flex justify-between gap-4 px-3 py-2">
                <span>{extra.label}</span>
                <span>{formatCents(extra.amountCents)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <Heading className={heading}>Shares</Heading>
        {sharesNote && <p className="label">{sharesNote}</p>}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-gray-700">Distance</dt>
          <dd className="text-right">{formatKm(trip.totalMeters)}</dd>
          {overridden && (
            <>
              <dt className="text-gray-700">Computed total</dt>
              <dd className="text-right line-through text-gray-600">
                {formatCents(trip.computedTotalCents ?? 0)}
              </dd>
            </>
          )}
          <dt className="font-semibold text-gray-800">
            {overridden ? "Total set by the driver" : "Total"}
          </dt>
          <dd className="text-right font-semibold">
            {formatCents(trip.totalCents ?? 0)}
          </dd>
        </dl>
        <ul className="flex flex-col divide-y divide-gray-200 rounded-lg border border-gray-200">
          {trip.participants.map((p) => (
            <li
              key={p.id}
              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 ${
                p.share?.status === "marked_paid" ? "bg-amber-50" : ""
              }`}
            >
              <MemberChip name={p.name} color={p.color} />
              <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
                {p.isDriver ? (
                  <span className="text-gray-700">
                    Driver, covers {formatCents(trip.driverCents ?? 0)}
                  </span>
                ) : p.removed ? (
                  <span className="text-gray-600">Did not come</span>
                ) : p.share ? (
                  <>
                    <span className="font-semibold">
                      {formatCents(p.share.amountCents)}
                    </span>
                    <ShareStatusBadge status={p.share.status} />
                  </>
                ) : (
                  <span className="text-gray-600">Owes nothing</span>
                )}
                {actions?.(p)}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
