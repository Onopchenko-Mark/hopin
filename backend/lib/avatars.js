import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { logger } from "./logger.js";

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
const MAX_INPUT_PIXELS = { png: 25e6, jpeg: 50e6, webp: 50e6 };
// Decodes run on libuv's 4 threads, which bcrypt and file I/O share
export const MAX_CONCURRENT_DECODES = 2;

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

// Stores an uploaded avatar and returns its URL path, or null when the bytes
// are not a PNG, JPEG or WebP image. The image is decoded and re-encoded, so
// the stored file holds only pixels: anything else the upload carried, such
// as HTML appended or hidden in metadata, and EXIF data like GPS position, is
// dropped.
export async function saveAvatar(buffer) {
  const type = sniffImageType(buffer);
  if (!type) return null;

  let image;
  try {
    image = await withDecodeSlot(() =>
      sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS[type] })
        .rotate() // apply the EXIF orientation before the EXIF data is dropped
        .resize(512, 512, { fit: "inside", withoutEnlargement: true })
        .toFormat(type)
        .toBuffer(),
    );
  } catch {
    return null; // truncated or corrupt, or the header lies about the content
  }

  const name = `${randomUUID()}.${type === "jpeg" ? "jpg" : type}`;
  await fs.promises.writeFile(path.join(AVATAR_DIR, name), image, {
    flag: "wx",
  });
  return `${AVATAR_URL_PATH}/${name}`;
}

// Deletes a stored avatar given its URL path. Anything that is not a plain
// file name in the avatar directory is ignored.
export async function removeAvatar(urlPath) {
  const name = /^\/uploads\/avatars\/([\w-]+\.\w+)$/.exec(urlPath ?? "")?.[1];
  if (!name) return;
  await fs.promises
    .rm(path.join(AVATAR_DIR, name), { force: true })
    .catch((err) => logger.error({ err, name }, "Failed to remove avatar"));
}
