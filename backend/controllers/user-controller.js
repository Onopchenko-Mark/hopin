import { prisma, userSafeSelect } from "../lib/prisma.js";
import { STRIPE_ENABLED, stripe } from "../lib/stripe.js";
import {
  consumeFailedAttempts,
  checkRateLimit,
  resetFailAttempts,
} from "../middleware/rate-limit.js";
import { disconnectUser, io } from "../lib/socket.js";
import { SocketEvents } from "../lib/socket-events.js";
import { releaseLock } from "../middleware/lock.js";
import { announceRemoval, groupInclude, removeMember } from "../lib/groups.js";
import { removeAvatar, saveAvatar } from "../lib/avatars.js";
import { validateName } from "../utils/validateInput.js";

// Helper function to broadcast user updates to group members
const broadcastUserUpdate = async (userId, updateType = "update") => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { ...userSafeSelect, groupId: true },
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
    console.error("Error broadcasting user update:", error);
  }
};

// Helper function to validate and find user with authorization
const findAndAuthorizeUser = async (
  userId,
  requestingUserId,
  requireOwnership = true,
) => {
  if (!userId) {
    if (await checkRateLimit(req, res)) return;
    throw new Error("Invalid user ID format");
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    if (await checkRateLimit(req, res)) return;
    throw new Error("User not found");
  }

  if (requireOwnership && user.id !== requestingUserId) {
    if (await checkRateLimit(req, res)) return;
    throw new Error("You can only update your own profile");
  }

  return user;
};

// Get subscription status of a user
export async function getSubscriptionstatus(req, res, next) {
  try {
    const userId = req.params.id;
    if (!userId || userId !== req.user?.id) {
      if (await checkRateLimit(req, res)) return;
      return res
        .status(403)
        .json({ error: "No userId passed or unauthorized to update account" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { subscription: { select: { status: true } } },
    });
    if (!user) {
      if (await checkRateLimit(req, res)) return;
      return res.status(404).json({ error: "User not found" });
    }

    await resetFailAttempts(req);
    // Without Stripe every feature is free, so report everyone as subscribed
    return res.status(200).json({
      subscriptionStatus: STRIPE_ENABLED
        ? user.subscription?.status || "inactive"
        : "active",
    });
  } catch (error) {
    console.error("Error getting subscription status:", error);
    await consumeFailedAttempts(req, next);
    return res.status(500).json({ error: "Failed to get subscription status" });
  }
}

// Update the user's name and avatar. The route has already checked that the
// user is updating their own profile.
export async function updateProfile(req, res) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: { avatar: true },
    });
    if (!user) return res.status(404).json({ error: "User not found" });

    const updateData = {};
    if (req.body.name !== undefined) {
      try {
        updateData.name = validateName(req.body.name);
      } catch (error) {
        if (await checkRateLimit(req, res)) return;
        return res.status(400).json({ error: error.message });
      }
    }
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
    console.error("Error updating user:", error);
    await consumeFailedAttempts(req);
    res.status(500).json({ error: "Failed to update user" });
  } finally {
    await releaseLock(req.lockKey);
  }
}

// Update user location. Destinations are Places and have their own endpoint.
export async function updatePostion(req, res, next) {
  try {
    const userId = req.params.id;
    if (req.query.field !== "location") {
      if (await checkRateLimit(req, res)) return;
      return res.status(400).json({
        error: "Invalid field parameter. Must be 'location'",
      });
    }

    // Find and authorize user (allow self-updates only for security)
    const user = await findAndAuthorizeUser(userId, req.user.id, true);

    const { latitude, longitude } = req.body;

    // Validate coordinates
    if (latitude === undefined || longitude === undefined) {
      return res.status(400).json({
        error: "Both latitude and longitude are required",
      });
    }

    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);

    if (
      isNaN(lat) ||
      isNaN(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return res.status(400).json({
        error:
          "Invalid coordinates. Latitude must be between -90 and 90, longitude between -180 and 180",
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: { location: { latitude: lat, longitude: lng } },
      select: userSafeSelect,
    });

    // Broadcast position update to group members
    await broadcastUserUpdate(userId, "locationUpdate");
    await resetFailAttempts(req);
    return res.status(200).json(updatedUser);
  } catch (error) {
    console.error("Error updating location:", error);
    await consumeFailedAttempts(req);
    if (error.message === "Invalid user ID format") {
      return res.status(400).json({ error: error.message });
    }
    if (error.message === "User not found") {
      return res.status(404).json({ error: error.message });
    }
    if (error.message === "You can only update your own profile") {
      return res.status(403).json({ error: error.message });
    }

    res.status(500).json({ error: "Failed to update location" });
  } finally {
    await releaseLock(req.lockKey);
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
    const userId = req.params.id;
    if (userId !== req.user.id) {
      return res
        .status(403)
        .json({ error: "You can only update your own destination" });
    }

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
    console.error("Error updating destination:", error);
    return res.status(500).json({ error: "Failed to update destination" });
  } finally {
    await releaseLock(req.lockKey);
  }
}

// Delete a user
export async function deleteUser(req, res, next) {
  try {
    const userId = req.params.id;
    if (!userId || userId !== req.user?.id) {
      if (await checkRateLimit(req, res)) return;
      return res
        .status(403)
        .json({ error: "No userId passed or unauthorized to delete account" });
    }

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
    disconnectUser(userId);
    await removeAvatar(user.avatar);

    // Best effort: the account is already gone, so a Stripe failure must not
    // fail the request
    const customerId = user.subscription?.customerId;
    if (stripe && customerId) {
      await stripe.customers.del(customerId).catch((error) => {
        console.error("Failed to delete Stripe customer", customerId, error);
      });
    }

    await resetFailAttempts(req);
    return res.status(204).end();
  } catch (error) {
    console.error("Error deleting user:", error);
    await consumeFailedAttempts(req, next);
    return res.status(500).json({ error: "Failed to delete user" });
  } finally {
    await releaseLock(req.lockKey);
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

    const group = await prisma.group.findUnique({
      where: { id: user.groupId },
      include: groupInclude,
    });

    if (!group) {
      return res.status(404).json({ error: "Group not found" });
    }

    return res.status(200).json(group);
  } catch (error) {
    console.error("Error fetching user's group:", error);
    res.status(500).json({ error: "Failed to fetch user's group" });
  }
}
