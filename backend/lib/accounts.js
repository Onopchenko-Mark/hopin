import { prisma } from "./prisma.js";
import { disconnectUser } from "./socket.js";
import { announceRemoval, lockGroup, removeMember } from "./groups.js";
import { retireAvatar } from "./avatars.js";
import { revokeUserTokens } from "../utils/jwt.js";

// A map color derived from the account id
export const userColor = (seed) => {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash = hash & hash;
  }
  const hue = Math.abs(hash % 360);
  return `hsl(${hue}, 80%, 50%)`;
};

// The user's group changed between reading it and locking the user
class GroupChanged extends Error {}

async function deleteInTx(tx, userId, dissolveGroups) {
  const seen = await tx.user.findUnique({
    where: { id: userId },
    select: { groupId: true },
  });
  if (!seen) return null;
  // The group before the user, the order every change to a group locks them
  // in, so that a concurrent create, join or leave cannot deadlock with this
  if (seen.groupId) await lockGroup(tx, seen.groupId);
  const [user] = await tx.$queryRaw`
    SELECT "groupId", "destinationId", "avatar" FROM "User"
    WHERE id = ${userId} FOR UPDATE`;
  if (!user) return null;
  if (user.groupId !== seen.groupId) throw new GroupChanged();
  const removal =
    user.groupId &&
    (await removeMember(
      tx,
      user.groupId,
      userId,
      dissolveGroups?.has(user.groupId) ? "dissolve" : "auto",
    ));
  await tx.user.delete({ where: { id: userId } });
  // The destination Place has no cascade
  if (user.destinationId) {
    await tx.place.deleteMany({ where: { id: user.destinationId } });
  }
  // Before the commit, so the sweep never finds it unreferenced and old
  await retireAvatar(user.avatar);
  return { removal };
}

// Deletes an account. It leaves its group first: a group it owns passes to
// the longest-standing member who is not a demo account, and one in the set
// dissolveGroups is deleted with everybody taken out of it; a group nobody is
// left in is deleted either way. Then the user and their destination go,
// every token is revoked and every socket closed. The avatar file is left to
// the sweep, which deletes it a day later (see retireAvatar). Donations stay
// on record without them, and trips with them as a deleted user. Returns
// false if there was no such account, also when a concurrent call deleted it
// first. The user's row is locked after their group's; if they entered or
// left a group in between, it starts over (at most 3 times).
export async function deleteAccount(userId, { dissolveGroups = null } = {}) {
  let deleted;
  for (let attempt = 1; ; attempt += 1) {
    try {
      deleted = await prisma.$transaction((tx) =>
        deleteInTx(tx, userId, dissolveGroups),
      );
      break;
    } catch (err) {
      if (!(err instanceof GroupChanged) || attempt === 3) throw err;
    }
  }
  if (!deleted) return false;
  try {
    if (deleted.removal) await announceRemoval(deleted.removal);
  } finally {
    // Signed in elsewhere too: those tokens now get a 401, which signs out
    await revokeUserTokens(userId);
    disconnectUser(userId);
  }
  return true;
}
