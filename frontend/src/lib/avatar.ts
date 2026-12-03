import { SERVER_URI } from "@/lib/apis/api";

// What the backend accepts as an avatar (backend/lib/avatars.js); it checks
// again, these only catch the common mistakes before the upload
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"];

// The backend stores an avatar as its path on the API server. Anything else,
// such as another scheme or host, is not shown. Components render it with
// next/image's unoptimized mode: the API host differs per deployment and the
// Next.js server cannot always reach the URL the browser uses (in Docker
// Compose, localhost:8080 is the backend only from the host).
export const avatarSrc = (path?: string | null) =>
  path && /^\/uploads\/avatars\/[\w-]+\.\w+$/.test(path)
    ? `${SERVER_URI}${path}`
    : undefined;
