import generateGroupId from "../utils/generateGroupId.js";
import { closeGroupRoom, io, setGroupRoom } from "../lib/socket.js";
import { SocketEvents } from "../lib/socket-events.js";
import { prisma, userSafeSelect } from "../lib/prisma.js";
import redisClient from "../lib/redis.js";

/**
 * Helper function to verify group exists in both Redis and Database
 * Cleans up inconsistencies automatically
 */
const verifyGroupExists = async (groupId) => {
  const redisExists = await redisClient.SISMEMBER("groupIds", groupId);

  if (!redisExists) {
    return { exists: false, error: "Group not found" };
  }

  const dbGroup = await prisma.group.findUnique({
    where: { id: groupId },
    include: {
      members: { select: userSafeSelect },
      owner: { select: userSafeSelect },
      driver: { select: userSafeSelect },
    },
  });

  if (!dbGroup) {
    // Group exists in Redis but not in DB - clean up Redis
    await redisClient.SREM("groupIds", groupId);
    return { exists: false, error: "Group not found" };
  }

  return { exists: true, group: dbGroup };
};

export const createGroup = async (req, res) => {
  const userId = req.user.id;
  const newGroupId = await generateGroupId();

  let redisUpdated = false;

  try {
    // Use a database transaction for atomicity
    await prisma.$transaction(async (tx) => {
      // Create the group
      const group = await tx.group.create({
        data: {
          id: newGroupId,
          ownerId: userId,
          members: {
            connect: { id: userId },
          },
        },
      });

      // Add the user to the group
      await tx.user.update({
        where: { id: userId },
        data: {
          groupId: newGroupId,
        },
      });

      return group;
    });

    // Add the group id to the redis set for quick access (outside transaction)
    await redisClient.SADD("groupIds", newGroupId);
    redisUpdated = true;

    // Include the group members, owner, and driver in the response
    const groupWithDetails = await prisma.group.findUnique({
      where: { id: newGroupId },
      include: {
        members: { select: userSafeSelect },
        owner: { select: userSafeSelect },
        driver: { select: userSafeSelect },
      },
    });

    await setGroupRoom(userId, newGroupId);

    res.status(201).json(groupWithDetails);
  } catch (error) {
    console.error("Error creating group:", error);

    // Rollback redis update if it was successful
    if (redisUpdated) {
      try {
        await redisClient.SREM("groupIds", newGroupId);
        console.log(`Cleaned up Redis entry for group ${newGroupId}`);
      } catch (redisError) {
        console.error(
          "Failed to remove group from Redis during cleanup:",
          redisError,
        );
      }
    }

    res.status(500).json({ error: "Internal server error" });
  }
};

export const joinGroup = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;

  if (!groupId) {
    return res.status(400).json({ error: "Group ID is required." });
  }

  try {
    // Verify group exists and get its current state
    const verification = await verifyGroupExists(groupId);
    if (!verification.exists) {
      return res.status(404).json({ error: verification.error });
    }

    const existingGroup = verification.group;

    // Check if user is already a member
    const isAlreadyMember = existingGroup.members.some(
      (member) => member.id === userId,
    );
    if (isAlreadyMember) {
      return res
        .status(400)
        .json({ error: "You are already a member of this group" });
    }

    // Use transaction to ensure atomicity
    await prisma.$transaction(async (tx) => {
      // Update user's groupId
      await tx.user.update({
        where: { id: userId },
        data: { groupId },
      });

      // Add user to group members
      await tx.group.update({
        where: { id: groupId },
        data: {
          members: {
            connect: { id: userId },
          },
        },
      });
    });

    // Get updated group details
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      include: {
        members: { select: userSafeSelect },
        owner: { select: userSafeSelect },
        driver: { select: userSafeSelect },
      },
    });

    // Tell the existing members, then move the joiner's sockets into the room
    io.to(groupId).emit(SocketEvents.NEW_MEMBER, {
      user: group.members.find((m) => m.id === userId),
    });
    await setGroupRoom(userId, groupId);

    res.status(200).json(group);
  } catch (error) {
    console.error("Error joining group:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const leaveGroup = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;

  if (!groupId) {
    return res.status(400).json({ error: "Group ID is required." });
  }

  try {
    // Verify group exists and get its current state
    const verification = await verifyGroupExists(groupId);
    if (!verification.exists) {
      return res.status(404).json({ error: verification.error });
    }

    const group = verification.group;

    // Check if the user is a member of the group
    const isMember = group.members.some((member) => member.id === userId);
    if (!isMember) {
      return res
        .status(403)
        .json({ error: "You are not a member of this group" });
    }

    const isOwner = group.ownerId === userId;
    const isLastMember = group.members.length === 1;

    // Use transaction for atomicity
    await prisma.$transaction(async (tx) => {
      // Get user's current destination before removing from group
      const userWithDestination = await tx.user.findUnique({
        where: { id: userId },
        select: { destinationId: true },
      });

      // Remove user from group members
      await tx.group.update({
        where: { id: groupId },
        data: {
          members: {
            disconnect: { id: userId },
          },
        },
      });

      // Update user's groupId to null and remove destination
      await tx.user.update({
        where: { id: userId },
        data: {
          groupId: null,
          destinationId: null, // Remove destination when leaving group
        },
      });

      // Delete the destination place if it exists
      if (userWithDestination?.destinationId) {
        await tx.place.delete({
          where: { id: userWithDestination.destinationId },
        });
      }

      // If owner leaves or last member, delete the group
      if (isOwner || isLastMember) {
        await tx.group.delete({ where: { id: groupId } });
      }
    });

    // The leaver stops receiving the group's events at once
    await setGroupRoom(userId, null);

    // Handle post-transaction cleanup and notifications
    if (isOwner || isLastMember) {
      // Remove the group ID from Redis
      try {
        await redisClient.SREM("groupIds", groupId);
      } catch (redisError) {
        console.error("Failed to remove group from Redis:", redisError);
      }

      if (isOwner) {
        // Notify all members that the group has been deleted
        io.to(groupId).emit(SocketEvents.GROUP_DELETED, {
          reason: "owner_left",
          message: "Group was deleted because the owner left",
        });
        closeGroupRoom(groupId);
      } else {
        // Last member left - no one to notify
        console.log(`Group ${groupId} deleted as last member left`);
      }
    } else {
      // Notify remaining members that the user has left
      io.to(groupId).emit(SocketEvents.MEMBER_LEFT, {
        userId,
        username:
          group.members.find((m) => m.id === userId)?.name || "Unknown user",
      });
    }

    res.status(200).json({
      message: "Successfully left the group",
      groupDeleted: isOwner || isLastMember,
    });
  } catch (error) {
    console.error("Error leaving group:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const getGroup = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;

  if (!groupId) {
    return res.status(400).json({ error: "Group ID is required." });
  }

  try {
    // Verify group exists and get its current state
    const verification = await verifyGroupExists(groupId);
    if (!verification.exists) {
      return res.status(404).json({ error: verification.error });
    }

    // Get full group details with safe user selections
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      include: {
        members: { select: userSafeSelect },
        owner: { select: userSafeSelect },
        driver: { select: userSafeSelect },
      },
    });

    // Check if the user is a member of the group
    const isMember = group.members.some((member) => member.id === userId);
    if (!isMember) {
      return res
        .status(403)
        .json({ error: "You are not a member of this group" });
    }

    res.status(200).json(group);
  } catch (error) {
    console.error("Error fetching group:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const becomeDriver = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;

  if (!groupId) {
    return res.status(400).json({ error: "Group ID is required." });
  }

  try {
    // Verify group exists and get its current state
    const verification = await verifyGroupExists(groupId);
    if (!verification.exists) {
      return res.status(404).json({ error: verification.error });
    }

    const group = verification.group;

    // Check if the user is a member of the group
    const isMember = group.members.some((member) => member.id === userId);
    if (!isMember) {
      return res
        .status(403)
        .json({ error: "You are not a member of this group" });
    }

    // Get current group with driver info
    const groupWithDriver = await prisma.group.findUnique({
      where: { id: groupId },
      include: {
        driver: { select: userSafeSelect },
      },
    });

    // Check if the group already has a driver
    if (groupWithDriver.driver) {
      return res.status(400).json({
        error: "Group already has a driver",
        currentDriver: groupWithDriver.driver,
      });
    }

    // Update the group to set the driver
    const updatedGroup = await prisma.group.update({
      where: { id: groupId },
      data: {
        driver: { connect: { id: userId } },
      },
      include: {
        members: { select: userSafeSelect },
        owner: { select: userSafeSelect },
        driver: { select: userSafeSelect },
      },
    });

    // Emit a socket event to notify all members that the user has become the driver
    io.to(groupId).emit(SocketEvents.DRIVER_CHANGED, {
      driver: updatedGroup.driver,
      message: `${updatedGroup.driver.name} is now the driver`,
    });

    res.status(200).json(updatedGroup);
  } catch (error) {
    console.error("Error becoming driver:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const unbecomeDriver = async (req, res) => {
  const { id: groupId } = req.params;
  const userId = req.user.id;

  if (!groupId) {
    console.log("Made it here in unbecomeDriver");
    return res.status(400).json({ error: "Group ID is required." });
  }

  try {
    // Verify group exists and get its current state
    const verification = await verifyGroupExists(groupId);
    if (!verification.exists) {
      return res.status(404).json({ error: verification.error });
    }

    const group = verification.group;

    // Check if the user is the driver of the group
    if (group.driver?.id !== userId) {
      return res
        .status(403)
        .json({ error: "You are not the driver of this group" });
    }

    // Update the group to remove the driver
    const updatedGroup = await prisma.group.update({
      where: { id: groupId },
      data: {
        driver: { disconnect: true },
      },
      include: {
        members: { select: userSafeSelect },
        owner: { select: userSafeSelect },
        driver: { select: userSafeSelect },
      },
    });

    // Emit a socket event to notify all members that the driver has changed
    io.to(groupId).emit(SocketEvents.DRIVER_CHANGED, {
      driver: null,
      message: `${group.driver.name} is no longer the driver`,
    });

    res.status(200).json(updatedGroup);
  } catch (error) {
    console.error("Error unbecoming driver:", error);
    res.status(500).json({ error: "Internal server error" });
  }
};

export const updateGroupRoute = async (req, res) => {
  try {
    const { id: groupId } = req.params;

    if (!groupId) {
      return res.status(400).json({ error: "Group ID is required." });
    }

    const verification = await verifyGroupExists(groupId);
    if (!verification.exists) {
      return res.status(404).json({ error: verification.error });
    }

    const group = verification.group;
    const isMember = group.members.some((member) => member.id === req.user.id);
    if (!isMember) {
      return res
        .status(403)
        .json({ error: "You are not a member of this group." });
    }

    const route = Object.keys(req.body || {}).length === 0 ? null : req.body;

    const updatedGroup = await prisma.group.update({
      where: { id: groupId },
      data: { route },
      include: {
        members: { select: userSafeSelect },
        owner: { select: userSafeSelect },
        driver: { select: userSafeSelect },
      },
    });

    io.to(groupId).emit(SocketEvents.ROUTE_UPDATED, {
      route: updatedGroup.route,
    });

    return res.status(200).json(updatedGroup);
  } catch (error) {
    console.error("Error updating group route:", error);
    return res.status(500).json({ error: "Failed to update group route" });
  }
};
