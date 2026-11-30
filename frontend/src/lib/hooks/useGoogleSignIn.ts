import { getProviders } from "next-auth/react";
import { useEffect, useState } from "react";

// Google sign-in is only registered when GOOGLE_CLIENT_ID is set on the server
export const useGoogleSignIn = () => {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    getProviders().then((providers) => setEnabled(!!providers?.google));
  }, []);

  return enabled;
};
