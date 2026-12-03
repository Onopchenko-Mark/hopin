import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { logger } from "./logger.js";
import { prisma } from "./prisma.js";

export const AVATAR_DIR = fileURLToPath(
  new URL("../uploads/avatars/", import.meta.url),
);
export const AVATAR_URL_PATH = "/uploads/avatars";
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
// Every upload is a full image decode, so uploads are limited, not only the
// failed ones (duration in seconds)
export const AVATAR_UPLOAD_LIMITS = {
  perUser: 10,
  perIP: 30,
  duration: 60 * 10,
};
// The largest image decoded. A PNG is decoded in full, so a small file can
// still be a costly one; JPEG and WebP shrink while they load, and phone
// photos must keep working.
export const MAX_INPUT_PIXELS = { png: 25e6, jpeg: 50e6, webp: 50e6 };
// Decodes run on libuv's 4 threads, which bcrypt and file I/O share
export const MAX_CONCURRENT_DECODES = 2;
// A replaced or deleted avatar is kept this long, so the nightly backup, which
// dumps the database and archives the files one after the other, holds every
// file its dump refers to. The sweep that deletes them runs this often.
export const AVATAR_GRACE_MS = 24 * 60 * 60 * 1000;
export const AVATAR_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

fs.mkdirSync(AVATAR_DIR, { recursive: true });

// Identifies a PNG, JPEG or WebP image by its magic bytes
function sniffImageType(b) {
  if (b.length < 12) return null;
  if (b.readBigUInt64BE(0) === 0x89504e470d0a1a0an) return "png";
  if (b.readUIntBE(0, 3) === 0xffd8ff) return "jpeg";
  if (
    b.toString("latin1", 0, 4) === "RIFF" &&
    b.toString("latin1", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

let decoding = 0;
const waiting = [];
async function withDecodeSlot(work) {
  if (decoding < MAX_CONCURRENT_DECODES) decoding += 1;
  else await new Promise((resolve) => waiting.push(resolve));
  try {
    return await work();
  } finally {
    // Hand the slot straight to the next decode, or free it
    if (waiting.length > 0) waiting.shift()();
    else decoding -= 1;
  }
}

const NOT_AN_IMAGE = {
  status: 400,
  error: "The avatar must be a PNG, JPEG or WebP image",
};

// Stores an uploaded avatar and resolves to { avatar: its URL path }, or to
// { status, error } when the bytes are not a PNG, JPEG or WebP image or have
// more pixels than MAX_INPUT_PIXELS allows for their type. The image is
// decoded and re-encoded, so the stored file holds only pixels: anything else
// the upload carried, such as HTML appended or hidden in metadata, and EXIF
// data like GPS position, is dropped.
export async function saveAvatar(buffer) {
  const type = sniffImageType(buffer);
  if (!type) return NOT_AN_IMAGE;

  let image;
  try {
    image = await withDecodeSlot(() =>
      sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS[type] })
        .rotate() // apply the EXIF orientation before the EXIF data is dropped
        .resize(512, 512, { fit: "inside", withoutEnlargement: true })
        .toFormat(type)
        .toBuffer(),
    );
  } catch (err) {
    if (/pixel limit/i.test(err?.message ?? "")) {
      return {
        status: 413,
        error: `The image is too large: at most ${MAX_INPUT_PIXELS[type] / 1e6} megapixels`,
      };
    }
    return NOT_AN_IMAGE; // truncated or corrupt, or the header lies about it
  }

  const name = `${randomUUID()}.${type === "jpeg" ? "jpg" : type}`;
  await fs.promises.writeFile(path.join(AVATAR_DIR, name), image, {
    flag: "wx",
  });
  return { avatar: `${AVATAR_URL_PATH}/${name}` };
}

// The file name of a stored avatar given its URL path, or null for anything
// that is not a plain file name in the avatar directory
const avatarFileName = (urlPath) =>
  /^\/uploads\/avatars\/([\w-]+\.\w+)$/.exec(urlPath ?? "")?.[1] ?? null;

// Deletes a stored avatar that no user ever referred to
export async function removeAvatar(urlPath) {
  const name = avatarFileName(urlPath);
  if (!name) return;
  await fs.promises
    .rm(path.join(AVATAR_DIR, name), { force: true })
    .catch((err) => logger.error({ err, name }, "Failed to remove avatar"));
}

// Marks an avatar that no user is going to refer to any more for deletion by
// the sweep once AVATAR_GRACE_MS have passed. Called before the change that
// drops the reference commits, so the sweep never sees the file both
// unreferenced and old. It stays at its path until then, so a backup
// whose dump still refers to it archives it too. Stored files are never
// modified, so their mtime is otherwise the time they were uploaded.
export async function retireAvatar(urlPath) {
  const name = avatarFileName(urlPath);
  if (!name) return;
  const now = new Date();
  await fs.promises
    .utimes(path.join(AVATAR_DIR, name), now, now)
    .catch((err) => {
      if (err.code !== "ENOENT") {
        logger.error({ err, name }, "Failed to retire avatar");
      }
    });
}

// Deletes the avatar files no user refers to that were retired (or, for
// files nobody ever referred to, written) more than AVATAR_GRACE_MS ago.
// Returns how many it deleted.
export async function sweepAvatars(now = Date.now()) {
  const names = (await fs.promises.readdir(AVATAR_DIR)).filter((name) =>
    /^[\w-]+\.\w+$/.test(name),
  );
  const users = await prisma.user.findMany({
    where: { avatar: { not: null } },
    select: { avatar: true },
  });
  const referenced = new Set(users.map((u) => avatarFileName(u.avatar)));
  let deleted = 0;
  for (const name of names) {
    if (referenced.has(name)) continue;
    const file = path.join(AVATAR_DIR, name);
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile() || stat.mtimeMs >= now - AVATAR_GRACE_MS) continue;
    await fs.promises.rm(file, { force: true });
    deleted++;
  }
  return deleted;
}

// Sweeps now and then every AVATAR_SWEEP_INTERVAL_MS
export function startAvatarSweeper() {
  const sweep = () =>
    sweepAvatars().catch((err) => logger.error({ err }, "Avatar sweep failed"));
  sweep();
  return setInterval(sweep, AVATAR_SWEEP_INTERVAL_MS).unref();
}
