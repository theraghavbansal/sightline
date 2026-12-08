import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest, FastifyReply } from 'fastify';

export const ADMIN_SESSION_COOKIE = 'sightline_admin_session';

export function isLoopbackAddress(hostOrIp: string | undefined): boolean {
  if (!hostOrIp) return false;
  const h = hostOrIp.toLowerCase().trim();
  return h === '127.0.0.1' || h === '::1' || h === 'localhost' || h === '::ffff:127.0.0.1';
}

export function isAllowedCorsOrigin(origin: string | undefined, requestHost?: string): boolean {
  if (!origin) return true; // Same-origin, curl, or server-to-server requests
  const extra = (process.env.SIGHTLINE_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.includes(origin)) return true;

  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]'
    ) {
      return true;
    }
    if (requestHost) {
      const normalizedHost = requestHost.split(',')[0]?.trim().toLowerCase();
      if (normalizedHost && parsed.host.toLowerCase() === normalizedHost) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function safeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function deriveAdminSessionValue(adminToken: string): string {
  return createHmac('sha256', adminToken).update('sightline-admin-session-v1').digest('hex');
}

function parseCookieValue(cookieHeader: string | undefined, targetName: string): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    if (name !== targetName) continue;
    const rawVal = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return '';
}

function getProvidedAdminToken(req: FastifyRequest): string {
  const headerToken =
    typeof req.headers['x-sightline-admin-token'] === 'string'
      ? req.headers['x-sightline-admin-token'].trim()
      : '';
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  return headerToken || bearerToken;
}

export function hasValidAdminAuth(req: FastifyRequest): boolean {
  const configuredToken = process.env.SIGHTLINE_ADMIN_TOKEN?.trim();
  if (!configuredToken) return false;

  const headerCandidate = getProvidedAdminToken(req);
  if (headerCandidate && safeTokenMatch(headerCandidate, configuredToken)) {
    return true;
  }

  const cookieCandidate = parseCookieValue(req.headers.cookie, ADMIN_SESSION_COOKIE);
  if (cookieCandidate && safeTokenMatch(cookieCandidate, deriveAdminSessionValue(configuredToken))) {
    return true;
  }

  return false;
}

export function isPublicReadOnlyEnabled(): boolean {
  return process.env.SIGHTLINE_PUBLIC_READONLY?.trim().toLowerCase() === 'true';
}

export function getAuthStatus(req: FastifyRequest): {
  authRequired: boolean;
  authenticated: boolean;
  misconfiguredPublicHost: boolean;
  publicReadOnly: boolean;
} {
  const configuredToken = process.env.SIGHTLINE_ADMIN_TOKEN?.trim();
  const bindHost = process.env.HOST ?? '127.0.0.1';
  const isLoopback = isLoopbackAddress(bindHost) && isLoopbackAddress(req.ip);

  if (configuredToken) {
    const isAuthed = hasValidAdminAuth(req);
    const readOnlyGuest = !isAuthed && isPublicReadOnlyEnabled();
    return {
      authRequired: !readOnlyGuest,
      authenticated: isAuthed,
      misconfiguredPublicHost: false,
      publicReadOnly: readOnlyGuest,
    };
  }

  if (!isLoopback) {
    return {
      authRequired: true,
      authenticated: false,
      misconfiguredPublicHost: true,
      publicReadOnly: false,
    };
  }

  return {
    authRequired: false,
    authenticated: true,
    misconfiguredPublicHost: false,
    publicReadOnly: false,
  };
}

export function isHttpsRequest(req: FastifyRequest): boolean {
  if (req.protocol === 'https') return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0]?.trim().toLowerCase() === 'https';
  }
  return false;
}

export function buildAdminSessionCookie(
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

async function enforceAdminOrLoopbackAccess(
  req: FastifyRequest,
  reply: FastifyReply,
  scopeLabel: string,
  allowPublicReadOnly = false,
): Promise<void> {
  const configuredToken = process.env.SIGHTLINE_ADMIN_TOKEN?.trim();
  const bindHost = process.env.HOST ?? '127.0.0.1';

  if (configuredToken) {
    if (hasValidAdminAuth(req)) {
      return;
    }
    if (allowPublicReadOnly && isPublicReadOnlyEnabled()) {
      return;
    }
    return reply.code(401).send({
      error: `Unauthorized: valid SIGHTLINE_ADMIN_TOKEN required for ${scopeLabel}.`,
    });
  }

  // No admin token set: only permit loopback client requests on a loopback bind
  if (!isLoopbackAddress(bindHost) || !isLoopbackAddress(req.ip)) {
    return reply.code(403).send({
      error: `Forbidden: Set SIGHTLINE_ADMIN_TOKEN before exposing ${scopeLabel} beyond localhost.`,
    });
  }
}

/**
 * Guards mutating endpoints (run control, generation, validation, replay, provider keys, evals):
 * - If SIGHTLINE_ADMIN_TOKEN is configured, requires matching Bearer or x-sightline-admin-token header.
 * - If bound to a non-loopback host without SIGHTLINE_ADMIN_TOKEN, blocks mutating access by default.
 */
export async function requireProtectedMutationGuard(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  return enforceAdminOrLoopbackAccess(req, reply, 'mutating endpoints', false);
}

/**
 * Guards benchmark read/data-access endpoints (runs, tasks, scenes, ground truth, exports, SSE):
 * - Allows zero-config loopback browsing on 127.0.0.1 when SIGHTLINE_ADMIN_TOKEN is unset.
 * - Allows unauthenticated GET/HEAD showcase access only when SIGHTLINE_ADMIN_TOKEN is set AND SIGHTLINE_PUBLIC_READONLY=true.
 * - Otherwise fails closed with 401/403 beyond loopback.
 */
export async function requireProtectedReadGuard(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  return enforceAdminOrLoopbackAccess(req, reply, 'benchmark data endpoints', true);
}

export function createSlidingWindowRateLimiter(maxRequestsPerMinute: number) {
  const buckets = new Map<string, number[]>();

  return async function rateLimitPreHandler(
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const cutoff = now - 60_000;
    const recent = (buckets.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= maxRequestsPerMinute) {
      return reply.code(429).send({
        error: `Rate limit exceeded (${maxRequestsPerMinute} requests/minute). Try again shortly.`,
      });
    }
    recent.push(now);
    buckets.set(key, recent);
  };
}
