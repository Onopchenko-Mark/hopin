import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "../lib/prisma.js";
import { MAX_ROUTE_COORDINATES } from "../lib/groups.js";
import { createUser, encodePolyline6, startServer } from "./helpers.js";

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

const origin = process.env.CLIENT_URI;

// A driver alone in their group
const driverGroup = async () => {
  const driver = await createUser();
  const auth = `Bearer ${driver.token}`;
  const { body } = await request(srv.server)
    .post("/api/groups")
    .set("Authorization", auth);
  await request(srv.server)
    .post(`/api/groups/${body.id}/become-driver`)
    .set("Authorization", auth);
  return { groupId: body.id, auth };
};

// A long trip at full resolution: 10,000 points, mostly at city spacing with
// highway stretches, about 390 km in all, through the most stops Mapbox
// accepts
const longRoute = (length = 10_000) => {
  let [lng, lat] = [-79.3871, 43.6426];
  const points = Array.from({ length }, (_, i) => {
    const step = i % 50 === 0 ? 0.01 : 0.0004;
    lng += step * Math.cos(i / 300);
    lat += step * Math.sin(i / 700) * 0.5;
    return [lng, lat].map((v) => Math.round(v * 1e6) / 1e6);
  });
  const checkpoints = Array.from(
    { length: MAX_ROUTE_COORDINATES - 1 },
    (_, i) => {
      const [longitude, latitude] = points[(i + 1) * 400];
      return {
        id: randomUUID(),
        name: `Member number ${i + 1}`,
        color: "#3366ff",
        location: { latitude, longitude },
      };
    },
  );
  return {
    geometry: encodePolyline6(points),
    distance: 612345.6,
    duration: 23456.7,
    legs: checkpoints.map(() => 25514.4),
    checkpoints,
  };
};

describe("route payload", () => {
  test("a 10,000-point route with 24 stops is accepted", async () => {
    const { groupId, auth } = await driverGroup();
    const route = longRoute();
    // 43,237 bytes: about 4 per point. The same line as 6-decimal GeoJSON
    // is about 228 KB, over the old 100 KB limit.
    const bytes = Buffer.byteLength(JSON.stringify(route));
    expect(bytes).toBeGreaterThan(40_000);
    expect(bytes).toBeLessThan(50_000);

    const res = await request(srv.server)
      .put(`/api/groups/${groupId}/route`)
      .set("Authorization", auth)
      .set("Origin", origin)
      .send(route);
    expect(res.status).toBe(200);
    expect(res.body.route).toEqual(route);
    const row = await prisma.group.findUnique({ where: { id: groupId } });
    expect(row.route).toEqual(route);
  });

  test("a route of more than 100,000 points is refused", async () => {
    const { groupId, auth } = await driverGroup();
    const res = await request(srv.server)
      .put(`/api/groups/${groupId}/route`)
      .set("Authorization", auth)
      .send({ ...longRoute(), geometry: "_seK_seK" + "??".repeat(150_000) });
    expect(res.status).toBe(400);
  });

  test("the route endpoint takes bodies over the 100 KB default", async () => {
    const { groupId, auth } = await driverGroup();
    const route = longRoute(30_000);
    expect(Buffer.byteLength(JSON.stringify(route))).toBeGreaterThan(102_400);
    const res = await request(srv.server)
      .put(`/api/groups/${groupId}/route`)
      .set("Authorization", auth)
      .send(route);
    expect(res.status).toBe(200);
  });

  test.each([
    ["a route", "put", "/api/groups/ABCD-EFGH/route", 513 * 1024, 413],
    ["anything else", "post", "/api/auth/signin", 101 * 1024, 413],
  ])(
    "%s over its body limit is a JSON 413 the browser can read",
    async (_, method, url, size, status) => {
      const res = await request(srv.server)
        [method](url)
        .set("Origin", origin)
        .send({ geometry: "?".repeat(size) });
      expect(res.status).toBe(status);
      expect(res.headers["access-control-allow-origin"]).toBe(origin);
      expect(res.headers["content-type"]).toMatch(/^application\/json/);
      expect(res.body).toEqual({ error: "request entity too large" });
    },
  );

  test("errors before the handler answer in JSON with CORS headers", async () => {
    const malformed = await request(srv.server)
      .post("/api/auth/signin")
      .set("Origin", origin)
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(malformed.status).toBe(400);
    expect(malformed.headers["access-control-allow-origin"]).toBe(origin);
    expect(malformed.body.error).toEqual(expect.any(String));

    const anonymous = await request(srv.server)
      .put("/api/groups/ABCD-EFGH/route")
      .set("Origin", origin)
      .send({});
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers["access-control-allow-origin"]).toBe(origin);
    expect(anonymous.body).toEqual({ error: "Authentication required" });
  });
});
