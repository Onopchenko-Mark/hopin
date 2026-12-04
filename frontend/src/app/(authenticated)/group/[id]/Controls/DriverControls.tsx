"use client";
import { useState } from "react";
import MemberOverview from "../MemberOverview/MemberOverview";
import RouteList from "./RouteList";
import { useGroupStore } from "@/stores/GroupStore";
import ControlsLayout from "./ControlsLayout";
import MobileSheet from "@/components/MobileSheet";
import { useIsMobile } from "@/lib/hooks/useIsMobile";
import useDeviceOrientation from "@/lib/hooks/useDeviceOrientation";
import { Compass } from "lucide-react";
import TripBanner from "../Trip/TripBanner";
import LocationInputsSection from "./LocationInputsSection";
import { formatKm, formatMinutes } from "@/components/trips/TripParts";

type PageType = "members" | "route";
export default function DriverControls() {
  const [page, setPage] = useState<PageType>("route");
  const group = useGroupStore((s) => s.group);
  const isMobile = useIsMobile();
  const { needsPermission, requestPermission } = useDeviceOrientation();

  if (!group) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-gray-500">Loading group information...</div>
      </div>
    );
  }

  const tab = (name: PageType) => ({
    hidden: page !== name,
    className: page === name ? "min-h-0 w-full flex flex-col" : "hidden",
  });
  // One card: on phones the sheet is the card already
  const panel = (
    <div className="flex flex-col w-full min-h-0 bg-surface md:rounded-xl md:shadow-md short:shrink-0">
      {/* Header Showing the Page Titles */}
      <DriverControlsHeader page={page} setPage={setPage} />
      {/* Both stay mounted, so an unsaved order of the stops survives a
          look at the members */}
      <div {...tab("route")}>
        <RouteOverview />
      </div>
      <div {...tab("members")}>
        <MemberOverview showHeader={false} />
      </div>
    </div>
  );

  // iOS only shares the compass after a tap
  const compassButton = needsPermission && (
    <button
      className="flex items-center gap-2 px-4 py-2 rounded-full bg-surface text-orange-700 font-semibold shadow-md hover:bg-gray-100 transition"
      onClick={requestPermission}
    >
      <Compass className="w-5 h-5" />
      Turn on compass
    </button>
  );

  return isMobile ? (
    <>
      <ControlsLayout>
        <LocationInputsSection />
        {compassButton}
        <TripBanner />
      </ControlsLayout>
      {/* Open, so the route and Start trip show without a swipe */}
      <MobileSheet startOpen>{panel}</MobileSheet>
    </>
  ) : (
    <ControlsLayout>
      <LocationInputsSection />
      {compassButton}
      <TripBanner />
      {panel}
    </ControlsLayout>
  );
}

// Switches between the route and the members, as a segmented control
const DriverControlsHeader = ({
  page,
  setPage,
}: {
  page: PageType;
  setPage: (page: PageType) => void;
}) => {
  const isRouteUpToDate = useGroupStore((s) => s.isRouteUpToDate);

  return (
    <div className="shrink-0 p-2 md:p-3">
      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-gray-100">
        <PageButton
          text="Route"
          isActive={page === "route"}
          onClick={() => setPage("route")}
          isNotification={!isRouteUpToDate}
        />
        <PageButton
          text="Members"
          isActive={page === "members"}
          onClick={() => setPage("members")}
        />
      </div>
    </div>
  );
};

const PageButton = ({
  text,
  isActive,
  onClick,
  isNotification = false,
}: {
  text: string;
  isActive: boolean;
  onClick: () => void;
  isNotification?: boolean;
}) => {
  return (
    <button
      type="button"
      aria-pressed={isActive}
      className={`flex items-center justify-center gap-2 px-3 py-1.5 rounded-md font-body text-base transition ${
        isActive
          ? "bg-surface text-gray-900 font-semibold shadow-xs"
          : "text-gray-600 hover:text-gray-900"
      }`}
      onClick={onClick}
    >
      {text}
      {isNotification && (
        <>
          <span aria-hidden className="w-2 h-2 rounded-full bg-orange-600" />
          <span className="sr-only">(needs updating)</span>
        </>
      )}
    </button>
  );
};

const RouteOverview = () => (
  <>
    <RouteList />
    <RouteInfo />
  </>
);

export const RouteInfo = () => {
  const route = useGroupStore((s) => s.group?.route);

  if (!route) return null;

  return (
    <dl className="shrink-0 grid grid-cols-2 border-t border-gray-200 font-body">
      <div className="px-4 py-3">
        <dt className="text-sm text-gray-600">Duration</dt>
        <dd className="text-lg font-semibold text-gray-900">
          {formatMinutes(route.duration)}
        </dd>
      </div>
      <div className="px-4 py-3 border-l border-gray-200">
        <dt className="text-sm text-gray-600">Distance</dt>
        <dd className="text-lg font-semibold text-gray-900">
          {formatKm(route.distance)}
        </dd>
      </div>
    </dl>
  );
};
