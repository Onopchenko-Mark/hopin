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
import { drawRoute } from "@/stores/MapStore";
import { Check as ConfirmIcon } from "lucide-react";
import toast from "react-hot-toast";
import { userApi } from "@/lib/apis/userAPI";
import { Place } from "@/types/location";

const LocationInputsSection = () => {
  const user = useUserStore((s) => s.user);
  const [destinationChanged, setDestinationChanged] = useState(false);
  const [destination, setDestination] = useState<Place | null>(null);
  const [saving, setSaving] = useState(false);
  // The group's copy of this user stays current through member_updated
  const currentDestination = useGroupStore(
    (s) => s.group?.members.find((m) => m.id === user?.id)?.destination,
  );
  const locationInputRef = useRef<LocationInputRef>(null);

  useEffect(() => {
    const drawUserRoute = async () => {
      if (!user?.location || !destination || !destinationChanged) return;

      // Draw the route on the map that is only visible to the user
      const privateRoute = await fetchRoute([user, destination]);
      if (!privateRoute) return;
      drawRoute(privateRoute, "user");
    };

    drawUserRoute();
  }, [user, destination, destinationChanged]);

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

  const handleConfirm = async () => {
    if (!destination) {
      toast.error("Please set a destination first.");
      return;
    }
    if (saving || !(await saveDestination(destination))) return;
    setDestinationChanged(false);
    locationInputRef.current?.reset(); // Reset LocationInput state
    toast.success("Your destination is set!");
  };

  const handleClear = async () => {
    if (await saveDestination(null)) toast.success("Destination cleared.");
  };

  const handleSelect = (place: Place) => {
    setDestination(place);
    setDestinationChanged(true);
  };

  return (
    <div className="flex flex-col gap-2 h-fit px-4 py-3 bg-white rounded-lg shadow-sm w-full">
      <div className="flex gap-4 items-center">
        <IconWrapper Icon={EndIcon} />
        <LocationInput
          ref={locationInputRef}
          placeholder="Enter destination"
          onSelect={handleSelect}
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
          <span className="truncate" title={currentDestination.address}>
            Going to <strong>{currentDestination.name}</strong>
          </span>
          <button
            className="p-1 rounded cursor-pointer hover:bg-gray-100"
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

export default LocationInputsSection;
