import { ErrorCodes, type ErrorCode } from '@viaucloudy/contracts';

/** Throw from anywhere in a request; the global error handler renders `{ error: { code, message, details } }`. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ErrorCode | (string & {}),
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const errors = {
  badRequest: (message = 'Bad request', details?: unknown) =>
    new AppError(400, ErrorCodes.validationFailed, message, details),
  unauthorized: (message = 'Authentication required') => new AppError(401, ErrorCodes.unauthorized, message),
  forbidden: (message = 'You do not have access to this resource', code: string = ErrorCodes.forbidden) =>
    new AppError(403, code, message),
  notFound: (what = 'Resource') => new AppError(404, ErrorCodes.notFound, `${what} not found`),
  conflict: (message: string, code: string = ErrorCodes.conflict) => new AppError(409, code, message),
  rateLimited: (message = 'Too many requests') => new AppError(429, ErrorCodes.rateLimited, message),
  internal: (message = 'Internal server error') => new AppError(500, ErrorCodes.internal, message),
};
