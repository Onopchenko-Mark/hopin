// An error that carries the HTTP status to answer with, a message written
// for the client and any headers to send with it. Throwing one inside a
// transaction rolls it back.
export class HttpError extends Error {
  constructor(status, message, headers) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}
