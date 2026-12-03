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
        <div className="min-h-0 w-full flex short:shrink-0">
          <MemberOverview />
        </div>
      )}
    </ControlsLayout>
  );
};

export default PassengerControls;
