/**
 * Central utility for resolving the canonical NOAH GAMING frontend URL and validating redirect origins.
 * Production canonical frontend domain: https://gaming.noahclubs.in
 */

export const CANONICAL_FRONTEND_URL = 'https://gaming.noahclubs.in';
export const DEV_DEFAULT_FRONTEND_URL = 'http://localhost:5173';

const LEGACY_PREVIEW_HOST_PATTERNS = [
  /^client-ebon-ten-20\.vercel\.app$/i,
  /\.vercel\.app$/i,
  /\.pages\.dev$/i,
];

function isLegacyPreviewHost(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return LEGACY_PREVIEW_HOST_PATTERNS.some((re) => re.test(parsed.hostname));
  } catch {
    return true;
  }
}

function isLocalhostUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

function normalizeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Explicit allowlist of trusted production frontend origins.
 */
export function getTrustedFrontendOrigins() {
  const origins = new Set([CANONICAL_FRONTEND_URL]);
  const envCandidates = [process.env.FRONTEND_URL, process.env.CLIENT_URL];
  for (const candidate of envCandidates) {
    const norm = normalizeHttpUrl(candidate);
    if (norm && !isLegacyPreviewHost(norm) && !isLocalhostUrl(norm)) {
      origins.add(norm);
    }
  }
  return Array.from(origins);
}

/**
 * Resolves the canonical frontend URL.
 * - In production: ALWAYS resolves to https://gaming.noahclubs.in (or explicitly configured non-preview production origin),
 *   never leaking localhost or legacy Vercel/Cloudflare preview URLs into customer emails or links.
 * - In development/test: allows localhost dev origin or configured FRONTEND_URL, falling back to http://localhost:5173.
 */
export function getFrontendUrl(req = null) {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const envUrl = normalizeHttpUrl(process.env.FRONTEND_URL) || normalizeHttpUrl(process.env.CLIENT_URL);
    if (envUrl && !isLegacyPreviewHost(envUrl) && !isLocalhostUrl(envUrl)) {
      return envUrl;
    }
    return CANONICAL_FRONTEND_URL;
  }

  // Non-production: respect explicit non-legacy FRONTEND_URL / CLIENT_URL if configured
  const explicit = normalizeHttpUrl(process.env.FRONTEND_URL) || normalizeHttpUrl(process.env.CLIENT_URL);
  if (explicit && !isLegacyPreviewHost(explicit)) {
    return explicit;
  }

  // Allow local dev origin from request if localhost
  if (req && typeof req.get === 'function') {
    const origin = normalizeHttpUrl(req.get('origin') || req.get('referer'));
    if (origin && isLocalhostUrl(origin)) {
      return origin;
    }
  }

  return DEV_DEFAULT_FRONTEND_URL;
}

/**
 * Validates that a frontend redirect URL belongs to an explicit trusted origin (prevents open redirects).
 */
export function isAllowedRedirectUrl(targetUrl) {
  const norm = normalizeHttpUrl(targetUrl);
  if (!norm) return false;
  const trusted = getTrustedFrontendOrigins();
  if (process.env.NODE_ENV !== 'production' && isLocalhostUrl(norm)) {
    return true;
  }
  return trusted.includes(norm);
}

/**
 * Builds a valid, safely encoded password-reset URL pointing to the canonical frontend.
 */
export function getPasswordResetUrl(token, req = null) {
  const baseUrl = getFrontendUrl(req);
  return `${baseUrl}#reset-password?token=${encodeURIComponent(token)}`;
}
