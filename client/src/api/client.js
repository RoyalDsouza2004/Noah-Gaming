import { mapApiError, emitConnectionStatus } from '../utils/errorHandler.js';

function resolveApiBaseUrl() {
  const envUrl = (
    import.meta.env.VITE_API_URL ||
    import.meta.env.VITE_API_BASE_URL ||
    ''
  ).trim();

  if (!envUrl) {
    if (
      import.meta.env.PROD &&
      typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      console.warn(
        '[NOAH GAMING] VITE_API_URL is not set in production. Please set VITE_API_URL=https://noah-gaming.onrender.com in your deployment dashboard.'
      );
    }
    return '/api';
  }

  const cleanUrl = envUrl.replace(/\/+$/, '');
  if (cleanUrl.startsWith('/')) return cleanUrl;
  if (cleanUrl.endsWith('/api')) return cleanUrl;
  return `${cleanUrl}/api`;
}

export const API_BASE_URL = resolveApiBaseUrl();

export function getAuthToken() {
  return localStorage.getItem('noah_auth_token') || localStorage.getItem('nexus_auth_token');
}

function storeAuthToken(token) {
  if (!token) return;
  localStorage.setItem('noah_auth_token', token);
  localStorage.setItem('nexus_auth_token', token);
}

let inFlightRefreshPromise = null;

/**
 * Single-flight refresh call: concurrent 401 responses share one /auth/refresh request
 * so token rotation never causes accidental logouts.
 */
export async function refreshAccessTokenSingleFlight() {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  inFlightRefreshPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data?.data?.token) {
        const mapped = mapApiError(null, { status: res.status, data });
        const err = new Error(mapped.message);
        Object.assign(err, mapped);
        throw err;
      }
      storeAuthToken(data.data.token);
      if (data.data.user) {
        localStorage.setItem('noah_user', JSON.stringify(data.data.user));
      }
      emitConnectionStatus('online');
      return data.data;
    } catch (err) {
      const mapped = mapApiError(err);
      if (mapped.isNetworkError) emitConnectionStatus('offline', mapped.message);
      else if (mapped.isServerUnavailable) emitConnectionStatus('server_down', mapped.message);
      const wrapped = new Error(mapped.message);
      Object.assign(wrapped, mapped);
      throw wrapped;
    } finally {
      clearTimeout(timer);
      inFlightRefreshPromise = null;
    }
  })();

  return inFlightRefreshPromise;
}

const SKIP_REFRESH_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/login-2fa/verify',
  '/auth/register/verify-otp',
]);

/**
 * Universal API Request Handler with timeout, single-flight sliding refresh, and centralized error mapping.
 */
export async function apiRequest(
  endpoint,
  { method = 'GET', body = null, headers = {}, timeoutMs = 20000, skipAuthRefresh = false, _isRetry = false } = {}
) {
  if (
    import.meta.env.PROD &&
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1' &&
    (!API_BASE_URL || API_BASE_URL === '/api')
  ) {
    throw new Error(
      'Production API URL is not configured. Please define VITE_API_URL in your hosting environment variables.'
    );
  }

  const token = getAuthToken();
  let cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  if (API_BASE_URL.endsWith('/api') && cleanEndpoint.startsWith('/api/')) {
    cleanEndpoint = cleanEndpoint.substring(4);
  }

  const defaultHeaders = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...headers,
  };

  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);

  const config = {
    method,
    headers: defaultHeaders,
    credentials: 'include',
    signal: controller.signal,
    ...(body ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  };

  try {
    const url = `${API_BASE_URL}${cleanEndpoint}`;
    const res = await fetch(url, config);
    clearTimeout(timeoutTimer);

    const contentType = res.headers.get('content-type') || '';
    let data = null;
    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => null);
    } else {
      const rawText = await res.text().catch(() => '');
      const isHtml = /<html|<!doctype/i.test(rawText);
      data = { message: isHtml ? '' : rawText.trim() };
    }

    if (!res.ok) {
      // Automatic sliding-session recovery on 401 (if eligible)
      const basePath = cleanEndpoint.split('?')[0];
      if (res.status === 401 && !skipAuthRefresh && !_isRetry && !SKIP_REFRESH_PATHS.has(basePath)) {
        try {
          await refreshAccessTokenSingleFlight();
          return apiRequest(endpoint, { method, body, headers, timeoutMs, skipAuthRefresh, _isRetry: true });
        } catch (refreshErr) {
          if (refreshErr.status === 401 && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('noah:session-expired'));
          }
          throw refreshErr;
        }
      }

      const mapped = mapApiError(null, { status: res.status, data });
      if (mapped.isServerUnavailable) {
        emitConnectionStatus('server_down', mapped.message);
      }
      const error = new Error(mapped.message);
      Object.assign(error, mapped);
      error.data = data;
      throw error;
    }

    emitConnectionStatus('online');
    return data;
  } catch (err) {
    clearTimeout(timeoutTimer);
    if (err?.code && err?.status !== undefined && err?.retryable !== undefined) {
      throw err;
    }
    const mapped = mapApiError(err);
    if (mapped.isNetworkError) emitConnectionStatus('offline', mapped.message);
    else if (mapped.isServerUnavailable) emitConnectionStatus('server_down', mapped.message);
    const wrapped = new Error(mapped.message);
    Object.assign(wrapped, mapped);
    wrapped.originalError = err;
    throw wrapped;
  }
}
