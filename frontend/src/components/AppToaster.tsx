import { Toaster } from "react-hot-toast";

// Toasts sit just below the header and never stack more than a few deep
export default function AppToaster() {
  return (
    <Toaster
      position="top-center"
      gutter={8}
      containerStyle={{ top: 64 }}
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
