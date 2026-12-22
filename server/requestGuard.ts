import type { IncomingHttpHeaders } from 'node:http';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Extra host names, for people who reach the app through their own proxy. */
const EXTRA = new Set(
  (process.env.CONFORMISTS_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
);

function isTrustedHost(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return LOOPBACK.has(hostname) || EXTRA.has(hostname);
  } catch {
    return false; // includes the opaque origin "null"
  }
}

/**
 * Accept only requests made by our own page or by a local tool.
 * - Origin: blocks other websites from calling the API (CSRF).
 * - Host: blocks a hostile domain re-pointed at 127.0.0.1 (DNS rebinding).
 */
export function isTrustedRequest(headers: IncomingHttpHeaders): boolean {
  if (!headers.host || !isTrustedHost(`http://${headers.host}`)) return false;
  return headers.origin === undefined || isTrustedHost(headers.origin);
}
