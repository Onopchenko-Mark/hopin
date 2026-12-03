// Socket.IO event names. frontend/src/lib/socketEvents.ts mirrors this list
// and tests/socket-events.test.js fails if the two drift apart.
export const SocketEvents = Object.freeze({
  // Server to group room
  NEW_MEMBER: "new_member",
  MEMBER_LEFT: "member_left",
  MEMBER_UPDATED: "member_updated",
  GROUP_DELETED: "group_deleted",
  OWNER_CHANGED: "owner_changed",
  DRIVER_CHANGED: "driver_changed",
  ROUTE_UPDATED: "route_updated",
  DRIVER_HEADING_UPDATED: "driver_heading_updated",
  // The owner issued a new join code; the old one no longer works
  JOIN_CODE_CHANGED: "join_code_changed",
  // Server to the group room and the trip's participants
  TRIP_STARTED: "trip_started",
  // Server to the group room: stops checked off, or the route changed
  TRIP_UPDATED: "trip_updated",
  TRIP_CANCELLED: "trip_cancelled",
  TRIP_FINISHED: "trip_finished",
  // Server to the rider and the driver of a share
  SHARE_UPDATED: "share_updated",
  // Server to the sockets of a token the user signed out, just before they
  // are closed: the session ended on purpose, not by expiry
  SIGNED_OUT: "signed_out",
  // Server to the user's own sockets: send your position again
  RESEND_LOCATION: "resend_location",
  // Server to the user's own sockets: they created or joined a group
  GROUP_JOINED: "group_joined",
  // Client to server
  UPDATE_HEADING: "update_heading",
});
