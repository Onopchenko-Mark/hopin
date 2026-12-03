import { prisma, userSafeSelect } from "../lib/prisma.js";
import {
  consumeFailedAttempts,
  checkRateLimit,
  resetFailAttempts,
} from "../middleware/rate-limit.js";
import { broadcastUserUpdate, findGroup } from "../lib/groups.js";
import { removeAvatar, retireAvatar, saveAvatar } from "../lib/avatars.js";
import { deleteAccount } from "../lib/accounts.js";
import { endDemo } from "../lib/demo.js";
import { logger } from "../lib/logger.js";
import { HttpError } from "../utils/httpError.js";

// Update the user's name and avatar. The route has already checked that the
// user is updating their own profile and validated the name.
export async function updateProfile(req, res) {
  try {
    // Anyone can start a demo without signing up, so it may not upload files
    if (req.file && req.user.demo) {
      return res
        .status(403)
        .json({ error: "A demo account cannot have a profile picture" });
    }
    // Checked before the image is processed; the avatar it replaces is read
    // again with the write below
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { id: true },
    });
    if (!user) return res.status(404).json({ error: "User not found" });

    const updateData = {};
    if (req.body.name !== undefined) updateData.name = req.body.name;
    if (req.file) {
      const saved = await saveAvatar(req.file.buffer);
      if (saved.error) {
        if (await checkRateLimit(req, res)) return;
        return res.status(saved.status).json({ error: saved.error });
      }
      updateData.avatar = saved.avatar;
    }

    // The row is locked while the avatar it replaces is read, so whatever
    // ran meanwhile, each request retires exactly the avatar it replaced
    const updatedUser = await prisma
      .$transaction(async (tx) => {
        const [row] = await tx.$queryRaw`
          SELECT avatar FROM "User" WHERE id = ${req.user.id} FOR UPDATE`;
        if (!row) return null;
        // Before the commit, so the sweep never finds it unreferenced and old
        if (updateData.avatar) await retireAvatar(row.avatar);
        return tx.user.update({
          where: { id: req.user.id },
          data: updateData,
          select: userSafeSelect,
        });
      })
      .catch(async (error) => {
        await removeAvatar(updateData.avatar); // nothing refers to it
        throw error;
      });
    if (!updatedUser) {
      await removeAvatar(updateData.avatar);
      return res.status(404).json({ error: "User not found" });
    }

    await resetFailAttempts(req);
    if (Object.keys(updateData).length > 0) {
      await broadcastUserUpdate(req.user.id, "profileUpdate");
    }
    return res.json(updatedUser);
  } catch (error) {
    logger.error({ err: error }, "Error updating user");
    await consumeFailedAttempts(req);
    res.status(500).json({ error: "Failed to update user" });
  }
}

// Update user location. Destinations are Places and have their own endpoint.
// The route has validated the coordinates. Only a group sees the position, so
// none is kept outside one: an update that arrives as the user leaves cannot
// bring back the position leaving forgot.
export async function updatePostion(req, res) {
  try {
    // A demo visitor stays where the demo put them, so their real position
    // is never stored
    if (req.user.demo) {
      return res
        .status(403)
        .json({ error: "A demo account keeps its demo position" });
    }
    const { latitude, longitude } = req.body;
    const { count } = await prisma.user.updateMany({
      where: { id: req.user.id, groupId: { not: null } },
      data: { location: { latitude, longitude } },
    });
    if (count) await broadcastUserUpdate(req.user.id, "locationUpdate");
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: userSafeSelect,
    });
    return res.status(200).json(user);
  } catch (error) {
    logger.error({ err: error }, "Error updating location");
    res.status(500).json({ error: "Failed to update location" });
  }
}

const isText = (value, maxLength) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  value.trim().length <= maxLength;
const isCoordinate = (value, limit) =>
  typeof value === "number" && Math.abs(value) <= limit;

// Returns why a { name, address, location } body is not a valid Place, or null
const placeError = ({ name, address, location } = {}) => {
  if (!isText(name, 200)) {
    return "name must be a non-empty string of at most 200 characters";
  }
  if (!isText(address, 500)) {
    return "address must be a non-empty string of at most 500 characters";
  }
  if (
    !isCoordinate(location?.latitude, 90) ||
    !isCoordinate(location?.longitude, 180)
  ) {
    return "location must have a latitude between -90 and 90 and a longitude between -180 and 180";
  }
  return null;
};

// PATCH sets the user's destination to the Place in the body, DELETE clears
// it. The new Place is linked and the previous one deleted in one
// transaction, so no orphan Place rows are left behind. Only a group sees the
// destination, so none is set outside one: a request that arrives as the
// user leaves cannot bring back the destination leaving deleted.
export async function updateDestination(req, res) {
  try {
    const userId = req.user.id;
    let place = null;
    if (req.method === "PATCH") {
      const error = placeError(req.body);
      if (error) return res.status(400).json({ error });
      const { name, address, location } = req.body;
      place = {
        name: name.trim(),
        address: address.trim(),
        location: {
          latitude: location.latitude,
          longitude: location.longitude,
        },
      };
    }

    const user = await prisma.$transaction(async (tx) => {
      // Lock the user's row so concurrent writes run one after another.
      // Otherwise both read the same old destinationId and one new Place is
      // left orphaned (or the second delete fails with a 500).
      const [row] = await tx.$queryRaw`
        SELECT "destinationId", "groupId" FROM "User"
        WHERE id = ${userId} FOR UPDATE`;
      // Deleted since the token was checked (another tab, the demo sweep)
      if (!row) throw new HttpError(404, "User not found");
      const { destinationId, groupId } = row;
      if (place && !groupId) {
        throw new HttpError(409, "Join a group before setting a destination");
      }
      // One UPDATE of the row: a nested create would update it twice, and the
      // second would wait for the group's lock that a leave holds while it
      // waits for this row (a deadlock)
      const created = place && (await tx.place.create({ data: place }));
      const updated = await tx.user.update({
        where: { id: userId },
        data: { destinationId: created?.id ?? null },
        select: userSafeSelect,
      });
      if (destinationId) {
        await tx.place.delete({ where: { id: destinationId } });
      }
      return updated;
    });

    await broadcastUserUpdate(userId, "destinationUpdate");
    return res.status(200).json(user);
  } catch (error) {
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message });
    }
    logger.error({ err: error }, "Error updating destination");
    return res.status(500).json({ error: "Failed to update destination" });
  }
}

// Delete a user. A demo visitor's whole demo goes with them.
export async function deleteUser(req, res) {
  try {
    const userId = req.user.id;
    const deleted = req.user.demo
      ? await endDemo(userId)
      : await deleteAccount(userId);
    if (!deleted) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found" });
    }
    await resetFailAttempts(req);
    return res.status(204).end();
  } catch (error) {
    logger.error({ err: error }, "Error deleting user");
    await consumeFailedAttempts(req);
    return res.status(500).json({ error: "Failed to delete user" });
  }
}

// Get the current user's group
// This endpoint returns the group details for the authenticated user
export async function getUserGroup(req, res) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { groupId: true },
    });

    if (!user?.groupId) {
      return res.status(404).json({ error: "User is not in a group" });
    }

    const group = await findGroup(user.groupId, req.user.id);

    if (!group) {
      return res.status(404).json({ error: "Group not found" });
    }

    return res.status(200).json(group);
  } catch (error) {
    logger.error({ err: error }, "Error fetching user's group");
    res.status(500).json({ error: "Failed to fetch user's group" });
  }
}
