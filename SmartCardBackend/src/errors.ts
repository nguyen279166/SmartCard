/** An error with an HTTP status and a stable code; the message is safe to show to users. */
export class AppError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}
