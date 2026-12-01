import { prisma } from "./prisma.js";
import { disconnectUser } from "./socket.js";
import { announceRemoval, removeMember } from "./groups.js";
import { removeAvatar } from "./avatars.js";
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

// Deletes an account. It leaves its group first: a group it owns passes to
// the longest-standing member, or with dissolveGroup is deleted with everybody
// taken out of it; a group nobody is left in is deleted either way. Then the
// user, their destination and avatar go, every token is revoked and every
// socket closed. Donations stay on record without them, and trips with them
// as a deleted user. Returns false if there was no such account, also when a
// concurrent call deleted it first.
export async function deleteAccount(userId, { dissolveGroup = false } = {}) {
  const deleted = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { groupId: true, destinationId: true, avatar: true },
    });
    if (!user) return null;
    const removal =
      user.groupId &&
      (await removeMember(
        tx,
        user.groupId,
        userId,
        dissolveGroup ? "dissolve" : "auto",
      ));
    const { count } = await tx.user.deleteMany({ where: { id: userId } });
    if (count === 0) return null;
    // The destination Place has no cascade
    if (user.destinationId) {
      await tx.place.deleteMany({ where: { id: user.destinationId } });
    }
    return { removal, avatar: user.avatar };
  });
  if (!deleted) return false;
  if (deleted.removal) await announceRemoval(deleted.removal);
  // Signed in elsewhere too: those tokens now get a 401, which signs out
  await revokeUserTokens(userId);
  disconnectUser(userId);
  await removeAvatar(deleted.avatar);
  return true;
}
