// Only the frontend may call the API from a browser. Requests without an
// Origin (curl, server to server) are allowed: the API authenticates with a
// bearer token, not cookies. Another origin gets no CORS headers, so the
// browser blocks it, rather than an error.
const corsOptions = {
  origin: (origin, callback) =>
    callback(null, !origin || origin === process.env.CLIENT_URI),
};

export default corsOptions;
