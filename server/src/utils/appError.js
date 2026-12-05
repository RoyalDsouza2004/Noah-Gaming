/**
 * Standardized operational application error for NOAH GAMING backend APIs.
 */
export class AppError extends Error {
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', errors = null, isOperational = true } = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.status = statusCode;
    this.code = code;
    this.errors = errors;
    this.isOperational = isOperational;
    Error.captureStackTrace?.(this, this.constructor);
  }

  static badRequest(message = 'Invalid request.', code = 'BAD_REQUEST', errors = null) {
    return new AppError(message, { statusCode: 400, code, errors });
  }

  static validation(message = 'Validation failed.', errors = null) {
    return new AppError(message, { statusCode: 422, code: 'VALIDATION_ERROR', errors });
  }

  static unauthorized(message = 'Your session has expired. Please log in again.', code = 'AUTH_REQUIRED') {
    return new AppError(message, { statusCode: 401, code });
  }

  static forbidden(message = 'You are not authorised to perform this action.', code = 'FORBIDDEN') {
    return new AppError(message, { statusCode: 403, code });
  }

  static notFound(message = 'The requested information could not be found.', code = 'NOT_FOUND') {
    return new AppError(message, { statusCode: 404, code });
  }

  static conflict(message = 'This slot is no longer available. Please select another time.', code = 'CONFLICT') {
    return new AppError(message, { statusCode: 409, code });
  }

  static serviceUnavailable(
    message = 'Our servers are temporarily unavailable. Please try again in a moment.',
    code = 'SERVICE_UNAVAILABLE'
  ) {
    return new AppError(message, { statusCode: 503, code });
  }
}
