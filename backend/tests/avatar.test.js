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
import { AVATAR_DIR } from "../lib/avatars.js";
import { createUser, startServer } from "./helpers.js";

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const HTML = Buffer.from(
  "<html><script>alert(document.domain)</script></html>",
);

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

  test("replacing an avatar deletes the old file", async () => {
    const { user, token } = await createUser();
    const first = await upload(token, user.id, await image("png"));
    const second = await upload(token, user.id, await image("webp"));
    expect(second.status).toBe(200);
    expect(newFiles()).toEqual([path.basename(second.body.avatar)]);
    expect(first.body.avatar).not.toBe(second.body.avatar);
  });

  test("the new file is removed when saving the profile fails", async () => {
    const { user, token } = await createUser();
    vi.spyOn(prisma.user, "update").mockRejectedValueOnce(new Error("db down"));
    const res = await upload(token, user.id, await image("png"));
    expect(res.status).toBe(500);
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
