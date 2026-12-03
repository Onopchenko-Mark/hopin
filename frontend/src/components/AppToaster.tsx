import { Toaster } from "react-hot-toast";

// Toasts sit 8px below the 56px header, which the demo banner pushes down
// by its height (see DemoBanner); a modal dialog covers the banner, so its
// own toaster does not move. They never stack more than a few deep.
export default function AppToaster({ belowBanner = true }) {
  return (
    <Toaster
      position="top-center"
      gutter={8}
      containerStyle={{
        top: belowBanner ? "calc(64px + var(--demo-banner-height, 0px))" : 64,
      }}
      toastOptions={{
        style: {
          borderRadius: "0.75rem",
          padding: "8px 12px",
          background: "var(--color-surface)",
          color: "var(--color-gray-900)",
        },
      }}
    />
  );
}
