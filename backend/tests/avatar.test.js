import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import sharp from "sharp";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { prisma } from "../lib/prisma.js";
import {
  AVATAR_DIR,
  AVATAR_GRACE_MS,
  AVATAR_UPLOAD_LIMITS,
  MAX_CONCURRENT_DECODES,
  saveAvatar,
  sweepAvatars,
} from "../lib/avatars.js";
import { createUser, startServer } from "./helpers.js";

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const HTML = Buffer.from(
  "<html><script>alert(document.domain)</script></html>",
);

const NOT_AN_IMAGE = "The avatar must be a PNG, JPEG or WebP image";

const image = (format) =>
  sharp({
    create: { width: 4, height: 4, channels: 3, background: "#3366ff" },
  })
    .toFormat(format)
    .toBuffer();

let srv;
beforeAll(async () => {
  srv = await startServer();
});
afterAll(() => srv.close());

// Every test removes the files it created
let filesBefore;
const newFiles = () =>
  fs.readdirSync(AVATAR_DIR).filter((name) => !filesBefore.includes(name));
beforeEach(() => {
  filesBefore = fs.readdirSync(AVATAR_DIR);
});
afterEach(() => {
  for (const name of newFiles()) fs.rmSync(path.join(AVATAR_DIR, name));
  vi.restoreAllMocks();
});

const patchProfile = (token, id) =>
  request(srv.server)
    .patch(`/api/users/${id}`)
    .set("Authorization", `Bearer ${token}`);

const upload = (token, id, buffer, filename = "avatar.png", contentType) =>
  patchProfile(token, id).attach("avatar", buffer, {
    filename,
    contentType: contentType ?? "image/png",
  });

const avatarOf = async (id) =>
  (await prisma.user.findUnique({ where: { id } })).avatar;

const fileOf = (avatar) => path.join(AVATAR_DIR, path.basename(avatar));
const TWO_DAYS_AGO = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

// Sweeps only the files this test created, so files other tests (or a local
// dev server) keep in the shared directory are left alone
const sweep = (now) => {
  vi.spyOn(fs.promises, "readdir").mockResolvedValueOnce(newFiles());
  return sweepAvatars(now);
};

describe("avatar upload", () => {
  test.each([
    ["an HTML file", HTML],
    [
      "an SVG",
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      ),
    ],
    ["a PNG signature followed by HTML", Buffer.concat([PNG_SIGNATURE, HTML])],
  ])("%s declared as a PNG is rejected", async (_, payload) => {
    const { user, token } = await createUser();
    const res = await upload(token, user.id, payload);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(NOT_AN_IMAGE);
    expect(newFiles()).toEqual([]);
    expect(await avatarOf(user.id)).toBeNull();
  });

  test.each([
    ["png", "png", "image/png"],
    ["jpeg", "jpg", "image/jpeg"],
    ["webp", "webp", "image/webp"],
  ])(
    "a %s is stored under the extension of its real type and served with nosniff",
    async (format, ext, contentType) => {
      const { user, token } = await createUser();
      // The client's file name and type are ignored
      const res = await upload(
        token,
        user.id,
        await image(format),
        "evil.html",
        "text/html",
      );
      expect(res.status).toBe(200);
      expect(res.body.avatar).toMatch(
        new RegExp(`^/uploads/avatars/[\\w-]+\\.${ext}$`),
      );
      expect(await avatarOf(user.id)).toBe(res.body.avatar);
      expect(newFiles()).toEqual([path.basename(res.body.avatar)]);

      const served = await request(srv.server).get(res.body.avatar);
      expect(served.status).toBe(200);
      expect(served.headers["content-type"]).toBe(contentType);
      expect(served.headers["x-content-type-options"]).toBe("nosniff");
      expect(served.headers["content-security-policy"]).toBe(
        "default-src 'none'; sandbox",
      );
    },
  );

  test("an image with HTML appended is stored without the HTML", async () => {
    const { user, token } = await createUser();
    const polyglot = Buffer.concat([await image("png"), HTML]);
    const res = await upload(token, user.id, polyglot);
    expect(res.status).toBe(200);
    const stored = fs.readFileSync(path.join(AVATAR_DIR, newFiles()[0]));
    expect(stored.includes("<script")).toBe(false);
  });

  test("uploading to another user's profile is 403 and writes no file", async () => {
    const victim = await createUser();
    const attacker = await createUser();
    const res = await upload(
      attacker.token,
      victim.user.id,
      await image("png"),
    );
    expect(res.status).toBe(403);
    expect(newFiles()).toEqual([]);
    expect(await avatarOf(victim.user.id)).toBeNull();
  });

  test("a file over the size limit is rejected with 413", async () => {
    const { user, token } = await createUser();
    const big = Buffer.concat([
      await image("png"),
      Buffer.alloc(5 * 1024 * 1024),
    ]);
    const res = await upload(token, user.id, big);
    expect(res.status).toBe(413);
    expect(newFiles()).toEqual([]);
  });

  test("an image over the pixel limit is rejected as too large", async () => {
    const { user, token } = await createUser();
    const huge = await sharp({
      create: { width: 8000, height: 7000, channels: 3, background: "#3366ff" },
    })
      .jpeg()
      .toBuffer();
    expect(huge.length).toBeLessThan(5 * 1024 * 1024);
    const res = await upload(token, user.id, huge);
    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/at most 50 megapixels/);
    expect(newFiles()).toEqual([]);
    expect(await avatarOf(user.id)).toBeNull();
  });

  test("a truncated image is rejected as not an image", async () => {
    const { user, token } = await createUser();
    const res = await upload(
      token,
      user.id,
      (await image("png")).subarray(0, 40),
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(NOT_AN_IMAGE);
    expect(newFiles()).toEqual([]);
  });

  test("replacing an avatar keeps the old file until the sweep", async () => {
    const { user, token } = await createUser();
    const first = await upload(token, user.id, await image("png"));
    fs.utimesSync(fileOf(first.body.avatar), TWO_DAYS_AGO, TWO_DAYS_AGO);
    const second = await upload(token, user.id, await image("webp"));
    expect(second.status).toBe(200);
    expect(first.body.avatar).not.toBe(second.body.avatar);
    expect(newFiles().sort()).toEqual(
      [first.body.avatar, second.body.avatar]
        .map((a) => path.basename(a))
        .sort(),
    );
    // Retired now, so a backup taken meanwhile still has it
    expect(fs.statSync(fileOf(first.body.avatar)).mtimeMs).toBeGreaterThan(
      Date.now() - 60_000,
    );
    expect((await request(srv.server).get(first.body.avatar)).status).toBe(200);
  });

  test("deleting an account keeps its avatar until the sweep", async () => {
    const { user, token } = await createUser();
    const { body } = await upload(token, user.id, await image("png"));
    const res = await request(srv.server)
      .delete(`/api/users/${user.id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(204);
    expect(newFiles()).toEqual([path.basename(body.avatar)]);
    expect(await sweep(Date.now() + AVATAR_GRACE_MS + 1000)).toBe(1);
    expect(newFiles()).toEqual([]);
  });

  test("the sweep removes retired avatars after the grace period", async () => {
    const { user, token } = await createUser();
    const first = await upload(token, user.id, await image("png"));
    const second = await upload(token, user.id, await image("webp"));
    expect(await sweep(Date.now() + AVATAR_GRACE_MS + 1000)).toBe(1);
    expect(newFiles()).toEqual([path.basename(second.body.avatar)]);
    expect(first.body.avatar).not.toBe(second.body.avatar);
  });

  test("the sweep keeps recently retired avatars", async () => {
    const { user, token } = await createUser();
    await upload(token, user.id, await image("png"));
    await upload(token, user.id, await image("webp"));
    expect(await sweep(Date.now())).toBe(0);
    expect(newFiles()).toHaveLength(2);
  });

  test("the sweep keeps old files that are referenced", async () => {
    const { user, token } = await createUser();
    const { body } = await upload(token, user.id, await image("png"));
    fs.utimesSync(fileOf(body.avatar), TWO_DAYS_AGO, TWO_DAYS_AGO);
    expect(await sweep(Date.now())).toBe(0);
    expect(newFiles()).toEqual([path.basename(body.avatar)]);
  });

  test("the new file is removed when saving the profile fails", async () => {
    const { user, token } = await createUser();
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
      new Error("db down"),
    );
    const res = await upload(token, user.id, await image("png"));
    expect(res.status).toBe(500);
    expect(newFiles()).toEqual([]);
  });

  test("an aborted upload keeps the lock until the update finishes", async () => {
    const { user, token } = await createUser();
    let open;
    const gate = new Promise((resolve) => (open = resolve));
    const original = prisma.user.findUnique.bind(prisma.user);
    vi.spyOn(prisma.user, "findUnique").mockImplementationOnce(async (args) => {
      await gate;
      return original(args);
    });
    await expect(
      upload(token, user.id, await image("png")).timeout(200),
    ).rejects.toThrow();

    const retry = await upload(token, user.id, await image("webp"));
    expect(retry.status).toBe(409);

    open();
    await vi.waitFor(async () => expect(await avatarOf(user.id)).toBeTruthy());
    expect(newFiles()).toEqual([path.basename(await avatarOf(user.id))]);
  });

  test("a stale avatar read does not leave the replaced file unretired", async () => {
    const { user, token } = await createUser();
    const first = await upload(token, user.id, await image("png"));
    fs.utimesSync(fileOf(first.body.avatar), TWO_DAYS_AGO, TWO_DAYS_AGO);
    // As if another upload had replaced it after this one read the row
    vi.spyOn(prisma.user, "findUnique").mockResolvedValueOnce({
      id: user.id,
      avatar: null,
    });
    const second = await upload(token, user.id, await image("webp"));
    expect(second.status).toBe(200);
    expect(await avatarOf(user.id)).toBe(second.body.avatar);
    expect(await sweep(Date.now())).toBe(0);
    expect(await sweep(Date.now() + AVATAR_GRACE_MS + 1000)).toBe(1);
    expect(newFiles()).toEqual([path.basename(second.body.avatar)]);
  });

  test("deleting the account mid-upload returns 404 and leaves no file", async () => {
    const { user, token } = await createUser();
    const original = prisma.$transaction.bind(prisma);
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(async (fn) => {
      await prisma.user.delete({ where: { id: user.id } });
      return original(fn);
    });
    const res = await upload(token, user.id, await image("png"));
    expect(res.status).toBe(404);
    expect(newFiles()).toEqual([]);
  });

  test("an avatar uploaded while the account is being deleted is retired with it", async () => {
    const { user, token } = await createUser();
    await upload(token, user.id, await image("png"));
    const group = await request(srv.server)
      .post("/api/groups")
      .set("Authorization", `Bearer ${token}`);
    expect(group.status).toBe(201);
    let deletion, uploaded;
    // Hold the group lock until the deletion has read the user and waits for
    // it, then upload a new avatar
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Group" WHERE id = ${group.body.id} FOR UPDATE`;
      deletion = request(srv.server)
        .delete(`/api/users/${user.id}`)
        .set("Authorization", `Bearer ${token}`)
        .then((res) => res);
      for (let waiting = 0; !waiting; ) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        [{ waiting }] = await prisma.$queryRaw`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND datname = current_database()`;
      }
      uploaded = await upload(token, user.id, await image("webp"));
      expect(uploaded.status).toBe(200);
      fs.utimesSync(fileOf(uploaded.body.avatar), TWO_DAYS_AGO, TWO_DAYS_AGO);
    });
    expect((await deletion).status).toBe(204);
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await sweep(Date.now())).toBe(0);
    expect(await sweep(Date.now() + AVATAR_GRACE_MS + 1000)).toBe(2);
    expect(newFiles()).toEqual([]);
  });

  test("text fields are capped before they are buffered", async () => {
    const { user, token } = await createUser();
    const tooMany = await patchProfile(token, user.id)
      .field("name", "One")
      .field("avatar", "")
      .field("extra", "Three");
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error).toBe("Too many fields");

    const tooLong = await patchProfile(token, user.id).field(
      "avatar",
      "x".repeat(2048),
    );
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error).toBe("Field value too long");
  });

  test("files that are not images are not served", async () => {
    fs.writeFileSync(path.join(AVATAR_DIR, "legacy.html"), HTML);
    const res = await request(srv.server).get("/uploads/avatars/legacy.html");
    expect(res.status).toBe(404);
  });
});

describe("avatar limits", () => {
  const { perUser, perIP } = AVATAR_UPLOAD_LIMITS;
  const uploadFrom = async (u, ip, format = "png") =>
    upload(u.token, u.user.id, await image(format)).set("X-Forwarded-For", ip);

  test("every upload counts toward the upload quota", async () => {
    const a = await createUser();
    let last;
    for (let i = 0; i < perUser; i++) {
      last = await uploadFrom(a, "203.0.113.40");
      expect(last.status).toBe(200);
    }
    const blocked = await uploadFrom(a, "203.0.113.40");
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: expect.any(String) });
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    // The replaced ones wait for the sweep; the blocked one was never stored
    expect(newFiles()).toHaveLength(perUser);
    expect(newFiles()).toContain(path.basename(last.body.avatar));
    expect(await avatarOf(a.user.id)).toBe(last.body.avatar);

    // Not for a name-only update, and not for another account elsewhere
    const named = await patchProfile(a.token, a.user.id)
      .set("X-Forwarded-For", "203.0.113.40")
      .field("name", "New Name");
    expect(named.status).toBe(200);
    expect((await uploadFrom(await createUser(), "203.0.113.41")).status).toBe(
      200,
    );
  });

  test("the per-IP quota spans accounts", async () => {
    const accounts = await Promise.all(
      Array.from({ length: Math.ceil(perIP / perUser) + 1 }, () =>
        createUser(),
      ),
    );
    for (let i = 0; i < perIP; i++) {
      const res = await uploadFrom(
        accounts[Math.floor(i / perUser)],
        "203.0.113.42",
      );
      expect(res.status).toBe(200);
    }
    expect((await uploadFrom(accounts.at(-1), "203.0.113.42")).status).toBe(
      429,
    );
  });

  test("retries past one account's quota leave the IP's to the others", async () => {
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => createUser()));
    for (let i = 0; i < perUser; i++) await uploadFrom(a, "203.0.113.43");
    for (let i = 0; i < 5; i++) {
      expect((await uploadFrom(a, "203.0.113.43")).status).toBe(429);
    }
    for (let i = 0; i < perIP - perUser; i++) {
      const res = await uploadFrom(i < perUser ? b : c, "203.0.113.43");
      expect(res.status).toBe(200);
    }
  });

  test("a PNG over 25 megapixels is rejected, a large JPEG photo is not", async () => {
    const { user, token } = await createUser();
    const create = (width, height) =>
      sharp({ create: { width, height, channels: 3, background: "#fff" } });
    const png = await create(5001, 5001).png().toBuffer();
    const res = await upload(token, user.id, png);
    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/at most 25 megapixels/);
    expect(newFiles()).toEqual([]);
    const jpeg = await create(6000, 5000).jpeg().toBuffer();
    expect((await upload(token, user.id, jpeg)).status).toBe(200);
  });

  test(`at most ${MAX_CONCURRENT_DECODES} images are decoded at once`, async () => {
    const toBuffer = sharp.prototype.toBuffer;
    let running = 0;
    let peak = 0;
    vi.spyOn(sharp.prototype, "toBuffer").mockImplementation(async function (
      ...args
    ) {
      running += 1;
      peak = Math.max(peak, running);
      try {
        return await toBuffer.apply(this, args);
      } finally {
        running -= 1;
      }
    });
    const png = await image("png");
    const saved = await Promise.all(
      Array.from({ length: 5 }, () => saveAvatar(png)),
    );
    expect(saved.every(Boolean)).toBe(true);
    expect(peak).toBe(MAX_CONCURRENT_DECODES);
  });
});

describe("profile name", () => {
  test.each(["<img src=x onerror=alert(1)>", "a".repeat(101), "   "])(
    "%j is rejected",
    async (name) => {
      const { user, token } = await createUser({ name: "Before" });
      const res = await patchProfile(token, user.id).field("name", name);
      expect(res.status).toBe(400);
      expect(
        (await prisma.user.findUnique({ where: { id: user.id } })).name,
      ).toBe("Before");
    },
  );

  test("accented names and digits are accepted", async () => {
    const { user, token } = await createUser();
    const res = await patchProfile(token, user.id).field(
      "name",
      "  Zo\u00eb  O'Brien-M\u00fcller 3rd ",
    );
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Zo\u00eb O'Brien-M\u00fcller 3rd");
  });
});

test("the migration turns absolute avatar URLs into paths", async () => {
  const { user } = await createUser();
  await prisma.user.update({
    where: { id: user.id },
    data: { avatar: "http://localhost:8080/uploads/avatars/avatar-1-2.jpeg" },
  });
  const [dir] = fs
    .readdirSync(new URL("../prisma/migrations/", import.meta.url))
    .filter((name) => name.endsWith("_relative_avatar_paths"));
  const sql = fs.readFileSync(
    new URL(`../prisma/migrations/${dir}/migration.sql`, import.meta.url),
    "utf8",
  );
  await prisma.$executeRawUnsafe(sql);
  expect(await avatarOf(user.id)).toBe("/uploads/avatars/avatar-1-2.jpeg");
});
