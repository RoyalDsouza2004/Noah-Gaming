import crypto from 'crypto';
import mongoose from 'mongoose';

const REDACTED_KEYS = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'refreshToken',
  'otp',
  'authorization',
  'cookie',
  'secret',
]);

function sanitizeLogObject(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const key of Object.keys(obj)) {
    if (REDACTED_KEYS.has(key.toLowerCase()) || /token|secret|password|otp|cookie/i.test(key)) {
      out[key] = '[REDACTED]';
    } else if (typeof obj[key] === 'object' && obj[key] !== null) {
      out[key] = '[OBJECT]';
    } else {
      out[key] = obj[key];
    }
  }
  return out;
}

/**
 * Attaches a safe correlation requestId to every request and response header.
 */
export const requestIdMiddleware = (req, res, next) => {
  const incoming = req.headers['x-request-id'];
  const safeIncoming =
    typeof incoming === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incoming.trim())
      ? incoming.trim()
      : null;
  req.requestId = safeIncoming || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
};

/**
 * Checks MongoDB availability for API routes (excluding /api/health).
 */
export const dbAvailabilityGuard = (req, res, next) => {
  if (req.path === '/health' || req.originalUrl?.startsWith('/api/health')) {
    return next();
  }
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Our servers are temporarily unavailable. Please try again in a moment.',
      requestId: req.requestId,
    });
  }
  next();
};

/**
 * 404 Not Found Handler
 */
export const notFoundHandler = (req, res) => {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    message: 'The requested information could not be found.',
    requestId: req.requestId,
  });
};

/**
 * Centralized Express Error Middleware
 * Maps operational, Mongoose, JWT, Razorpay, Resend, CORS, and unexpected errors into safe JSON.
 */
export const globalErrorHandler = (err, req, res, next) => {
  const requestId = req?.requestId || crypto.randomUUID();

  // Log securely on server without exposing raw tokens/passwords
  console.error('[API Error]', {
    requestId,
    method: req?.method,
    path: req?.originalUrl,
    status: err?.statusCode || err?.status || 500,
    code: err?.code,
    name: err?.name,
    message: err?.message,
    query: sanitizeLogObject(req?.query),
  });

  if (res.headersSent) {
    return next(err);
  }

  // 1. CORS policy rejection
  if (err?.message && err.message.includes('CORS policy')) {
    return res.status(403).json({
      success: false,
      code: 'CORS_FORBIDDEN',
      message: 'Origin is not authorized to access this service.',
      requestId,
    });
  }

  // 2. Malformed JSON body
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err?.status === 400)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_JSON',
      message: 'Invalid request payload format.',
      requestId,
    });
  }

  // 3. Payload too large
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      success: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'The submitted data is too large. Please reduce the size and try again.',
      requestId,
    });
  }

  // 4. Mongoose ValidationError
  if (err?.name === 'ValidationError' && err?.errors) {
    const fieldErrors = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    return res.status(422).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: fieldErrors[0]?.message || 'Validation failed. Please check your input.',
      errors: fieldErrors,
      requestId,
    });
  }

  // 5. Mongoose CastError (invalid ObjectId)
  if (err?.name === 'CastError') {
    return res.status(400).json({
      success: false,
      code: 'INVALID_ID',
      message: 'The provided identifier format is invalid.',
      requestId,
    });
  }

  // 6. MongoDB Duplicate Key (11000)
  if (err?.code === 11000) {
    return res.status(409).json({
      success: false,
      code: 'DUPLICATE_RECORD',
      message: 'A matching record already exists.',
      requestId,
    });
  }

  // 7. MongoDB Connection / Topology Failures
  if (
    err?.name === 'MongoNetworkError' ||
    err?.name === 'MongoServerSelectionError' ||
    err?.name === 'MongooseServerSelectionError' ||
    err?.name === 'MongoTimeoutError'
  ) {
    return res.status(503).json({
      success: false,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Our servers are temporarily unavailable. Please try again in a moment.',
      requestId,
    });
  }

  // 8. JWT Errors
  if (err?.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      code: 'SESSION_EXPIRED',
      message: 'Your session has expired. Please log in again.',
      requestId,
    });
  }
  if (err?.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      code: 'INVALID_TOKEN',
      message: 'Invalid authentication session. Please log in again.',
      requestId,
    });
  }

  // 9. Request Timeout
  if (err?.code === 'ETIMEDOUT' || err?.statusCode === 408 || err?.status === 408) {
    return res.status(408).json({
      success: false,
      code: 'REQUEST_TIMEOUT',
      message: 'The request is taking too long. Please try again.',
      requestId,
    });
  }

  // 10. Known operational error (AppError or controller-thrown error with explicit status < 500)
  const statusCode = Number(err?.statusCode || err?.status) || 500;
  if (statusCode < 500) {
    const safeCode =
      err?.code ||
      (statusCode === 401
        ? 'AUTH_REQUIRED'
        : statusCode === 403
        ? 'FORBIDDEN'
        : statusCode === 404
        ? 'NOT_FOUND'
        : statusCode === 409
        ? 'CONFLICT'
        : statusCode === 422
        ? 'VALIDATION_ERROR'
        : statusCode === 429
        ? 'RATE_LIMITED'
        : 'BAD_REQUEST');

    return res.status(statusCode).json({
      success: false,
      code: safeCode,
      message: err?.message || 'Unable to complete your request.',
      ...(err?.errors ? { errors: err.errors } : {}),
      requestId,
    });
  }

  // 11. 5xx External / Unexpected Server Error (never leak stack traces or internal details)
  const isProviderErr = /razorpay|resend|cloudinary|enotfound|econnrefused/i.test(String(err?.message || ''));
  return res.status(statusCode === 503 ? 503 : 500).json({
    success: false,
    code: isProviderErr ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR',
    message: isProviderErr
      ? 'Our servers are temporarily unavailable. Please try again in a moment.'
      : 'Something went wrong. Please try again.',
    requestId,
  });
};
