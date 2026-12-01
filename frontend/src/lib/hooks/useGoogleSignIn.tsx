"use client";

import { createContext, useContext } from "react";

// Whether Google sign-in is registered, which only the server knows (see the
// (auth) layout). Passing it down puts the button in the first render, rather
// than having it pop in after a fetch and push the page around.
const GoogleSignIn = createContext(false);

export function GoogleSignInProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  return <GoogleSignIn value={enabled}>{children}</GoogleSignIn>;
}

export const useGoogleSignIn = () => useContext(GoogleSignIn);
