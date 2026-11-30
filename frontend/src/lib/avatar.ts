import { SERVER_URI } from "@/lib/apis/api";

// The backend stores an avatar as its path on the API server. Anything else,
// such as another scheme or host, is not shown.
export const avatarSrc = (path?: string | null) =>
  path && /^\/uploads\/avatars\/[\w-]+\.\w+$/.test(path)
    ? `${SERVER_URI}${path}`
    : undefined;
