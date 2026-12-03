// Where an ended session goes. A demo token (payload demo: true) has no
// password to sign in again with, so the sign-in page says the demo ended.
// The payload is only decoded, not verified: it picks a message, nothing
// more. No imports, so the middleware can use it.
export const isDemoToken = (accessToken?: string) => {
  try {
    const part = accessToken!
      .split(".")[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    return (
      JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, "=")))
        .demo === true
    );
  } catch {
    return false;
  }
};

export const expiredUrl = (accessToken?: string) =>
  isDemoToken(accessToken) ? "/?expired=demo" : "/?expired=1";
