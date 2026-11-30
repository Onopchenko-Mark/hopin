import LocationInputsSection from "./LocationInputsSection";
import MemberOverview from "../MemberOverview/MemberOverview";
import MobileSheet from "@/components/MobileSheet";
import { useIsMobile } from "@/lib/hooks/useIsMobile";
import ControlsLayout from "./ControlsLayout";
import TripBanner from "../Trip/TripBanner";

const PassengerControls = () => {
  const isMobile = useIsMobile();

  return (
    <ControlsLayout>
      <LocationInputsSection />
      <TripBanner />

      {isMobile ? (
        <MobileSheet>
          <MemberOverview />
        </MobileSheet>
      ) : (
        <div className="flex-1 min-h-0 w-full flex">
          <MemberOverview />
        </div>
      )}
    </ControlsLayout>
  );
};

export default PassengerControls;
