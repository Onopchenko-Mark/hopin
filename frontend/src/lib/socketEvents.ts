// Socket.IO event names. Mirrors backend/lib/socket-events.js; a backend test
// fails if the two lists drift apart.
export const SocketEvents = {
  // Server to group room
  NEW_MEMBER: "new_member",
  MEMBER_LEFT: "member_left",
  MEMBER_UPDATED: "member_updated",
  GROUP_DELETED: "group_deleted",
  OWNER_CHANGED: "owner_changed",
  DRIVER_CHANGED: "driver_changed",
  ROUTE_UPDATED: "route_updated",
  DRIVER_HEADING_UPDATED: "driver_heading_updated",
  // Client to server
  UPDATE_HEADING: "update_heading",
} as const;
