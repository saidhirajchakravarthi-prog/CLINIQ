import crypto from 'node:crypto';

const DEVELOPMENT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
];

function parseConfiguredOrigin(value, production) {
  if (!value || value.includes('*')) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    !['https:', 'http:'].includes(url.protocol)
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
    || (production && url.protocol !== 'https:')
  ) return null;
  return url.origin;
}

function getTrustedOrigins() {
  const production = process.env.NODE_ENV === 'production';
  const configured = process.env.CLINIQ_TRUSTED_ORIGINS;
  if (configured === undefined) {
    return new Set(production
      ? []
      : DEVELOPMENT_ORIGINS.map((origin) => parseConfiguredOrigin(origin, false)));
  }

  const values = configured.split(',').map((origin) => origin.trim());
  if (values.length === 0 || values.some((origin) => !origin)) return new Set();
  const parsed = values.map((origin) => parseConfiguredOrigin(origin, production));
  if (parsed.some((origin) => !origin)) return new Set();
  return new Set(parsed);
}

function parseOriginHeader(value) {
  if (typeof value !== 'string' || value === 'null') return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    !['https:', 'http:'].includes(url.protocol)
    || url.username
    || url.password
    || value !== url.origin
  ) return null;
  return url.origin;
}

function parseRefererHeader(value) {
  if (typeof value !== 'string') return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  return url.origin;
}

export function isTrustedBrowserOrigin(headers) {
  const hasOrigin = typeof headers.origin === 'string';
  const hasReferer = typeof headers.referer === 'string';
  if (!hasOrigin && !hasReferer) return false;

  const trustedOrigins = getTrustedOrigins();
  const origin = hasOrigin ? parseOriginHeader(headers.origin) : null;
  const refererOrigin = hasReferer ? parseRefererHeader(headers.referer) : null;
  if ((hasOrigin && !origin) || (hasReferer && !refererOrigin)) return false;
  if (origin && !trustedOrigins.has(origin)) return false;
  if (refererOrigin && !trustedOrigins.has(refererOrigin)) return false;
  return !origin || !refererOrigin || origin === refererOrigin;
}

export function createCsrfToken(sessionId) {
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{40,50}$/.test(sessionId)) {
    throw new TypeError('An active session identifier is required to create a CSRF token.');
  }
  return crypto
    .createHmac('sha256', sessionId)
    .update('CLINIQ-CSRF-v1')
    .digest('base64url');
}

export function validateCsrfToken(sessionId, suppliedToken) {
  if (
    typeof suppliedToken !== 'string'
    || !/^[A-Za-z0-9_-]{43}$/.test(suppliedToken)
  ) return false;
  const expected = Buffer.from(createCsrfToken(sessionId));
  const supplied = Buffer.from(suppliedToken);
  return expected.length === supplied.length
    && crypto.timingSafeEqual(expected, supplied);
}
