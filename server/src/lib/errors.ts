export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const Errors = {
  unauthorized: (message = 'Authentication required') =>
    new AppError(401, 'UNAUTHORIZED', message),
  forbidden: (code = 'FORBIDDEN', message = 'Access denied') =>
    new AppError(403, code, message),
  notFound: (message = 'Resource not found') =>
    new AppError(404, 'NOT_FOUND', message),
  conflict: (code: string, message: string, details?: Record<string, unknown>) =>
    new AppError(409, code, message, details),
  badRequest: (code = 'BAD_REQUEST', message = 'Invalid request') =>
    new AppError(400, code, message),
  tooManyRequests: (message = 'Too many requests') =>
    new AppError(429, 'RATE_LIMITED', message),
  notImplemented: (message = 'Feature not implemented') =>
    new AppError(501, 'NOT_IMPLEMENTED', message),
};
