import { SERVER_URI } from "@/lib/apis/api";

// The backend stores an avatar as its path on the API server. Anything else,
// such as another scheme or host, is not shown. Components render it with
// next/image's unoptimized mode: the API host differs per deployment and the
// Next.js server cannot always reach the URL the browser uses (in Docker
// Compose, localhost:8080 is the backend only from the host).
export const avatarSrc = (path?: string | null) =>
  path && /^\/uploads\/avatars\/[\w-]+\.\w+$/.test(path)
    ? `${SERVER_URI}${path}`
    : undefined;
