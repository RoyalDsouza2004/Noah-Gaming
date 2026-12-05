import { showToast } from './toast.js';

const SENSITIVE_OR_RAW_PATTERN = /stack|at\s+\w+\s+\(|mongo|mongoose|econnrefused|enotfound|internal server error|razorpay_key|jwt_secret/i;

function isSafeDisplayMessage(msg) {
  if (!msg || typeof msg !== 'string') return false;
  const trimmed = msg.trim();
  if (!trimmed || trimmed === 'undefined' || trimmed === 'null' || trimmed === '[object Object]') {
    return false;
  }
  if (SENSITIVE_OR_RAW_PATTERN.test(trimmed)) return false;
  return true;
}

/**
 * Centralized frontend API error mapper.
 * Converts any network, timeout, HTTP, or provider error into a safe, user-friendly object.
 */
export function mapApiError(err, { status = null, data = null } = {}) {
  const resolvedStatus = status ?? err?.status ?? err?.statusCode ?? 0;
  const resolvedCode = data?.code || err?.code || '';
  const rawMessage = data?.message || data?.errors?.[0]?.message || err?.message || '';
  const fieldErrors = Array.isArray(data?.errors) ? data.errors : Array.isArray(err?.fieldErrors) ? err.fieldErrors : [];

  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const isTimeout = err?.name === 'AbortError' || resolvedStatus === 408 || resolvedStatus === 504 || resolvedCode === 'REQUEST_TIMEOUT';
  const isNetworkFetchError =
    resolvedStatus === 0 &&
    !isTimeout &&
    (err?.name === 'TypeError' || /fetch|network/i.test(String(err?.message || '')));

  if (isBrowserOffline) {
    return {
      status: 0,
      code: 'NETWORK_OFFLINE',
      message: 'Unable to connect. Check your internet connection and try again.',
      isNetworkError: true,
      isServerUnavailable: false,
      isTimeout: false,
      isAuthError: false,
      retryable: true,
      fieldErrors: [],
    };
  }

  if (isTimeout) {
    return {
      status: resolvedStatus || 408,
      code: 'REQUEST_TIMEOUT',
      message: 'The request is taking too long. Please try again.',
      isNetworkError: false,
      isServerUnavailable: false,
      isTimeout: true,
      isAuthError: false,
      retryable: true,
      fieldErrors: [],
    };
  }

  if (
    resolvedStatus === 502 ||
    resolvedStatus === 503 ||
    resolvedCode === 'SERVICE_UNAVAILABLE' ||
    resolvedCode === 'DATABASE_UNAVAILABLE' ||
    isNetworkFetchError
  ) {
    return {
      status: resolvedStatus || 503,
      code: resolvedCode || 'SERVICE_UNAVAILABLE',
      message: 'NOAH GAMING is temporarily unavailable. Please try again shortly.',
      isNetworkError: false,
      isServerUnavailable: true,
      isTimeout: false,
      isAuthError: false,
      retryable: true,
      fieldErrors: [],
    };
  }

  if (resolvedStatus === 401) {
    const authCode = resolvedCode || 'SESSION_EXPIRED';
    const message =
      authCode === 'INVALID_CREDENTIALS'
        ? isSafeDisplayMessage(rawMessage)
          ? rawMessage
          : 'Invalid credentials. Please check your details and try again.'
        : isSafeDisplayMessage(rawMessage) && !/jwt|token/i.test(rawMessage)
        ? rawMessage
        : 'Your session has expired. Please log in again.';
    return {
      status: 401,
      code: authCode,
      message,
      isNetworkError: false,
      isServerUnavailable: false,
      isTimeout: false,
      isAuthError: true,
      retryable: false,
      fieldErrors,
    };
  }

  if (resolvedStatus === 403) {
    return {
      status: 403,
      code: resolvedCode || 'FORBIDDEN',
      message: isSafeDisplayMessage(rawMessage) ? rawMessage : 'You are not authorised to perform this action.',
      isNetworkError: false,
      isServerUnavailable: false,
      isTimeout: false,
      isAuthError: false,
      retryable: false,
      fieldErrors,
    };
  }

  if (resolvedStatus === 404) {
    return {
      status: 404,
      code: resolvedCode || 'NOT_FOUND',
      message: isSafeDisplayMessage(rawMessage) ? rawMessage : 'The requested information could not be found.',
      isNetworkError: false,
      isServerUnavailable: false,
      isTimeout: false,
      isAuthError: false,
      retryable: false,
      fieldErrors,
    };
  }

  if (resolvedStatus === 409) {
    return {
      status: 409,
      code: resolvedCode || 'CONFLICT',
      message: isSafeDisplayMessage(rawMessage)
        ? rawMessage
        : 'This slot is no longer available. Please select another time.',
      isNetworkError: false,
      isServerUnavailable: false,
      isTimeout: false,
      isAuthError: false,
      retryable: false,
      fieldErrors,
    };
  }

  if (resolvedStatus === 422 || resolvedStatus === 400) {
    return {
      status: resolvedStatus,
      code: resolvedCode || 'VALIDATION_ERROR',
      message: isSafeDisplayMessage(rawMessage) ? rawMessage : 'Please check your input and try again.',
      isNetworkError: false,
      isServerUnavailable: false,
      isTimeout: false,
      isAuthError: false,
      retryable: false,
      fieldErrors,
    };
  }

  if (resolvedStatus === 429) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      message: isSafeDisplayMessage(rawMessage) ? rawMessage : 'Too many requests. Please wait a moment and try again.',
      isNetworkError: false,
      isServerUnavailable: false,
      isTimeout: false,
      isAuthError: false,
      retryable: true,
      fieldErrors: [],
    };
  }

  return {
    status: resolvedStatus || 500,
    code: resolvedCode || 'INTERNAL_ERROR',
    message: 'Something went wrong. Please try again.',
    isNetworkError: false,
    isServerUnavailable: false,
    isTimeout: false,
    isAuthError: false,
    retryable: resolvedStatus >= 500,
    fieldErrors: [],
  };
}

export function emitConnectionStatus(status, message = '') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('noah:connection-status', { detail: { status, message } }));
}

export function notifyApiErrorOnce(err, toastId = null) {
  const mapped = mapApiError(err);
  showToast.error(mapped.message, toastId ? { id: toastId } : undefined);
  return mapped;
}
