"use client";
import { useEffect, useState, useRef } from "react";
import LocationInput, {
  LocationInputRef,
} from "@/components/inputs/LocationInput";
import { useUserStore } from "@/stores/UserStore";
import { updateGroupMember, useGroupStore } from "@/stores/GroupStore";
import { MapPin as EndIcon, X as ClearIcon } from "lucide-react";
import IconWrapper from "@/components/IconWrapper";
import { fetchRoute } from "@/lib/apis/directionsAPI";
import {
  centerOnLocation,
  clearRoute,
  drawRoute,
  useMapStore,
} from "@/stores/MapStore";
import { Check as ConfirmIcon } from "lucide-react";
import toast from "react-hot-toast";
import { userApi } from "@/lib/apis/userAPI";
import { Place } from "@/types/location";

const LocationInputsSection = () => {
  const userId = useUserStore((s) => s.user?.id);
  const [destinationChanged, setDestinationChanged] = useState(false);
  const [destination, setDestination] = useState<Place | null>(null);
  const [saving, setSaving] = useState(false);
  // The group's copy of this user stays current through member_updated
  const currentDestination = useGroupStore(
    (s) => s.group?.members.find((m) => m.id === userId)?.destination,
  );
  const locationInputRef = useRef<LocationInputRef>(null);
  useDestinationPin(userId, currentDestination);

  // The place whose route preview should be on the map
  const previewing = useRef<Place | null>(null);
  // The map outlives this page: take the preview along, and stop one still
  // being fetched from being drawn once the page is gone
  useEffect(() => {
    const pick = previewing;
    return () => {
      pick.current = null;
      clearRoute("user");
    };
  }, []);

  // Sets (or with null clears) the destination; the server tells the group
  const saveDestination = async (place: Place | null) => {
    setSaving(true);
    try {
      updateGroupMember(await userApi.setDestination(place));
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to update your destination.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  // The pressed button goes away, so focus moves to the input rather than
  // the page. Only when pressed from the keyboard (a click with detail 0):
  // after a tap, focusing the input would open the phone's keyboard.
  const handleConfirm = async (e: React.MouseEvent) => {
    const fromKeyboard = e.detail === 0;
    if (!destination) {
      toast.error("Please set a destination first.");
      return;
    }
    if (saving || !(await saveDestination(destination))) return;
    setDestinationChanged(false);
    previewing.current = null;
    locationInputRef.current?.reset(); // Reset LocationInput state and preview
    if (fromKeyboard) locationInputRef.current?.focus();
  };

  const handleClear = async (e: React.MouseEvent) => {
    const fromKeyboard = e.detail === 0;
    if ((await saveDestination(null)) && fromKeyboard) {
      locationInputRef.current?.focus();
    }
  };

  // Previews the route from here to the picked place, visible only to this
  // user. Fetched once per pick, not again as the user moves.
  const handleSelect = async (place: Place) => {
    setDestination(place);
    setDestinationChanged(true);
    previewing.current = place;
    // Drop an earlier pick's preview; this one is drawn once it loads
    clearRoute("user");

    const from = useUserStore.getState().user;
    if (!from?.location) return;
    try {
      const preview = await fetchRoute([from, place]);
      // A later pick replaces this one
      if (previewing.current === place) drawRoute(preview, "user");
    } catch (error) {
      console.error("Failed to preview the route:", error);
      if (previewing.current === place) {
        toast.error("Could not preview the route to this place.");
      }
    }
  };

  // An edit after a pick drops it, so Confirm saves only what the field shows
  const handleEdit = () => {
    if (!previewing.current) return;
    previewing.current = null; // Also keeps a preview in flight from drawing
    setDestination(null);
    setDestinationChanged(false);
    clearRoute("user");
  };

  return (
    <div className="flex flex-col gap-2 h-fit px-4 py-3 bg-surface rounded-xl shadow-md w-full">
      <div className="flex gap-4 items-center">
        <IconWrapper Icon={EndIcon} />
        <LocationInput
          ref={locationInputRef}
          placeholder="Enter destination"
          onSelect={handleSelect}
          onEdit={handleEdit}
        />
        {destinationChanged && (
          <button
            className="p-2 btn bg-(image:--button-purple-gradient)"
            aria-label="Confirm destination"
            disabled={saving}
            onClick={handleConfirm}
          >
            <ConfirmIcon className="w-4 h-4 text-white" />
          </button>
        )}
      </div>
      {currentDestination && (
        <div className="flex gap-2 items-center justify-between text-sm text-gray-600">
          <button
            type="button"
            className="truncate text-left rounded cursor-pointer hover:underline"
            title={currentDestination.address}
            onClick={() => centerOnLocation(currentDestination.location)}
          >
            Going to <strong>{currentDestination.name}</strong>
          </button>
          <button
            className="p-1 rounded cursor-pointer enabled:hover:bg-gray-100 disabled:opacity-50"
            aria-label="Clear destination"
            disabled={saving}
            onClick={handleClear}
          >
            <ClearIcon className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};

// Pins the saved destination on the map in the user's color, unless the
// group's route already has a pin there for their drop-off. Markers are not
// part of the map's style, so the pin outlasts a change of theme.
const useDestinationPin = (userId?: string, destination?: Place | null) => {
  const map = useMapStore((s) => s.map);
  const Marker = useMapStore((s) => s.Marker);
  const color = useUserStore((s) => s.user?.color);
  const { latitude, longitude } = destination?.location ?? {};
  const onRoute = useGroupStore(
    (s) =>
      !!s.group?.route?.checkpoints.some(
        (c) =>
          c.id === `${userId}:dropoff` &&
          c.location.latitude === latitude &&
          c.location.longitude === longitude,
      ),
  );

  useEffect(() => {
    if (!map || !Marker || latitude == null || longitude == null || onRoute) {
      return;
    }
    const marker = new Marker({ color })
      .setLngLat([longitude, latitude])
      .addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, Marker, color, latitude, longitude, onRoute]);
};

export default LocationInputsSection;
