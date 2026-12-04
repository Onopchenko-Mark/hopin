import { prisma, userSafeSelect } from "../lib/prisma.js";
import { markFailed, resetFailAttempts } from "../middleware/rate-limit.js";
import { broadcastUserUpdate, findGroup } from "../lib/groups.js";
import { removeAvatar, retireAvatar, saveAvatar } from "../lib/avatars.js";
import { deleteAccount } from "../lib/accounts.js";
import { endDemo } from "../lib/demo.js";
import { HttpError } from "../utils/httpError.js";

const userNotFound = () => new HttpError(404, "User not found");

// Updates the user's name and avatar. The route has checked that the account
// is the caller's and validated the name.
export async function updateProfile(req, res) {
  // Anyone can start a demo without signing up, so it may not upload files
  if (req.file && req.user.demo) {
    throw new HttpError(403, "A demo account cannot have a profile picture");
  }
  // Checked before the image is processed; the avatar it replaces is read
  // again with the write below
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { id: true },
  });
  if (!user) throw userNotFound();

  const updateData = {};
  if (req.body.name !== undefined) updateData.name = req.body.name;
  if (req.file) {
    const saved = await saveAvatar(req.file.buffer);
    if (saved.error) {
      markFailed(req);
      throw new HttpError(saved.status, saved.error);
    }
    updateData.avatar = saved.avatar;
  }

  // The row is locked while the avatar it replaces is read, so each request
  // retires exactly the avatar it replaced, whatever ran meanwhile
  const updatedUser = await prisma
    .$transaction(async (tx) => {
      const [row] = await tx.$queryRaw`
        SELECT avatar FROM "User" WHERE id = ${req.user.id} FOR UPDATE`;
      if (!row) throw userNotFound();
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

  await resetFailAttempts(req);
  if (Object.keys(updateData).length > 0) {
    await broadcastUserUpdate(req.user.id, "profileUpdate");
  }
  res.json(updatedUser);
}

// Stores the position the route has validated. Only a group sees it, so none
// is kept outside one: an update that arrives as the user leaves cannot bring
// back the position leaving forgot.
export async function updatePosition(req, res) {
  // A demo visitor stays where the demo put them, so their real position is
  // never stored
  if (req.user.demo) {
    throw new HttpError(403, "A demo account keeps its demo position");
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
  res.status(200).json(user);
}

// PATCH sets the user's destination to the Place the route has validated,
// DELETE clears it. The new Place is linked and the previous one deleted in
// one transaction, so no orphan Place is left. Only a group sees the
// destination, so none is set outside one: a request that arrives as the user
// leaves cannot bring back the destination leaving deleted.
export async function updateDestination(req, res) {
  const userId = req.user.id;
  const place = req.method === "PATCH" ? req.body : null;

  const user = await prisma.$transaction(async (tx) => {
    // The row lock makes concurrent writes run one after another, because
    // both would otherwise read the same old destinationId and orphan a Place
    const [row] = await tx.$queryRaw`
      SELECT "destinationId", "groupId" FROM "User"
      WHERE id = ${userId} FOR UPDATE`;
    // Deleted since the token was checked (another tab, the demo sweep)
    if (!row) throw userNotFound();
    const { destinationId, groupId } = row;
    if (place && !groupId) {
      throw new HttpError(409, "Join a group before setting a destination");
    }
    // One UPDATE of the row, because a nested create would update it twice
    // and the second would deadlock with a leave waiting for this row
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
  res.status(200).json(user);
}

// A demo visitor's whole demo goes with them
export async function deleteUser(req, res) {
  const userId = req.user.id;
  const deleted = req.user.demo
    ? await endDemo(userId)
    : await deleteAccount(userId);
  if (!deleted) {
    markFailed(req);
    throw userNotFound();
  }
  await resetFailAttempts(req);
  res.status(204).end();
}

export async function getUserGroup(req, res) {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: { groupId: true },
  });
  if (!user?.groupId) throw new HttpError(404, "User is not in a group");
  const group = await findGroup(user.groupId, req.user.id);
  if (!group) throw new HttpError(404, "Group not found");
  res.status(200).json(group);
}
