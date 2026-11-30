import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { SocketEvents } from "../lib/socket-events.js";

test("the frontend uses the same socket event names as the backend", () => {
  const source = readFileSync(
    new URL("../../frontend/src/lib/socketEvents.ts", import.meta.url),
    "utf8",
  );
  const frontend = Object.fromEntries(
    [...source.matchAll(/^\s*(\w+): "([^"]+)",$/gm)].map(([, k, v]) => [k, v]),
  );
  expect(frontend).toEqual({ ...SocketEvents });
});
