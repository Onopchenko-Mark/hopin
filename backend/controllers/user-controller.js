import { memberSelect, prisma, userSafeSelect } from "../lib/prisma.js";
import { stripe } from "../lib/stripe.js";
import { isSubscribed } from "../lib/entitlements.js";
import {
  consumeFailedAttempts,
  checkRateLimit,
  resetFailAttempts,
} from "../middleware/rate-limit.js";
import { disconnectUser, io } from "../lib/socket.js";
import { SocketEvents } from "../lib/socket-events.js";
import { announceRemoval, findGroup, removeMember } from "../lib/groups.js";
import { removeAvatar, saveAvatar } from "../lib/avatars.js";
import { revokeUserTokens } from "../utils/jwt.js";
import { logger } from "../lib/logger.js";

// Sends the user's public fields (no email) to the rest of their group
const broadcastUserUpdate = async (userId, updateType = "update") => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { ...memberSelect, groupId: true },
    });

    if (user && user.groupId) {
      const { groupId, ...safeUser } = user;
      io.to(groupId).emit(SocketEvents.MEMBER_UPDATED, {
        user: safeUser,
        updateType,
        timestamp: new Date().toISOString(),
      });
    }
  } catch (error) {
    logger.error({ err: error }, "Error broadcasting user update");
  }
};

// Get subscription status of a user
export async function getSubscriptionstatus(req, res) {
  try {
    const userId = req.user.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { subscription: { select: { status: true } } },
    });
    if (!user) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found" });
    }

    await resetFailAttempts(req);
    // Stripe's status, and whether it unlocks the paid features (always true
    // without Stripe, where everything is free)
    const subscribed = await isSubscribed(userId);
    return res.status(200).json({
      subscriptionStatus: user.subscription?.status || "inactive",
      subscribed,
    });
  } catch (error) {
    logger.error({ err: error }, "Error getting subscription status");
    await consumeFailedAttempts(req);
    return res.status(500).json({ error: "Failed to get subscription status" });
  }
}

// Update the user's name and avatar. The route has already checked that the
// user is updating their own profile and validated the name.
export async function updateProfile(req, res) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { avatar: true },
    });
    if (!user) return res.status(404).json({ error: "User not found" });

    const updateData = {};
    if (req.body.name !== undefined) updateData.name = req.body.name;
    if (req.file) {
      updateData.avatar = await saveAvatar(req.file.buffer);
      if (!updateData.avatar) {
        if (await checkRateLimit(req, res)) return;
        return res
          .status(400)
          .json({ error: "The avatar must be a PNG, JPEG or WebP image" });
      }
    }

    const updatedUser = await prisma.user
      .update({
        where: { id: req.user.id },
        data: updateData,
        select: userSafeSelect,
      })
      .catch(async (error) => {
        await removeAvatar(updateData.avatar); // nothing refers to it
        throw error;
      });
    if (updateData.avatar) await removeAvatar(user.avatar);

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
// The route has validated the coordinates.
export async function updatePostion(req, res) {
  try {
    const { latitude, longitude } = req.body;
    const updatedUser = await prisma.user.update({
      where: { id: req.user.id },
      data: { location: { latitude, longitude } },
      select: userSafeSelect,
    });
    await broadcastUserUpdate(req.user.id, "locationUpdate");
    return res.status(200).json(updatedUser);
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
// transaction, so no orphan Place rows are left behind.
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
      const [{ destinationId }] = await tx.$queryRaw`
        SELECT "destinationId" FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const updated = await tx.user.update({
        where: { id: userId },
        data: { destination: place ? { create: place } : { disconnect: true } },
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
    logger.error({ err: error }, "Error updating destination");
    return res.status(500).json({ error: "Failed to update destination" });
  }
}

// Delete a user
export async function deleteUser(req, res) {
  try {
    const userId = req.user.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { subscription: true },
    });

    if (!user) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found" });
    }

    // Leave the group first (the longest-standing member inherits it, or it
    // is deleted if nobody is left), then delete the user; the subscription
    // goes with it by cascade. The destination Place has no cascade.
    const removal = await prisma.$transaction(async (tx) => {
      const { groupId, destinationId } = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { groupId: true, destinationId: true },
      });
      const removal =
        groupId && (await removeMember(tx, groupId, userId, "auto"));
      await tx.user.delete({ where: { id: userId } });
      if (destinationId) {
        await tx.place.deleteMany({ where: { id: destinationId } });
      }
      return removal;
    });
    if (removal) await announceRemoval(removal);
    // Signed in elsewhere too: those tokens now get a 401, which signs out
    await revokeUserTokens(userId);
    disconnectUser(userId);
    await removeAvatar(user.avatar);

    // Best effort: the account is already gone, so a Stripe failure must not
    // fail the request
    const customerId = user.subscription?.customerId;
    if (stripe && customerId) {
      await stripe.customers.del(customerId).catch((error) => {
        logger.error(
          { err: error, customerId },
          "Failed to delete Stripe customer",
        );
      });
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

    const group = await findGroup(user.groupId);

    if (!group) {
      return res.status(404).json({ error: "Group not found" });
    }

    return res.status(200).json(group);
  } catch (error) {
    logger.error({ err: error }, "Error fetching user's group");
    res.status(500).json({ error: "Failed to fetch user's group" });
  }
}
