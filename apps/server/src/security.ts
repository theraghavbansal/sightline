import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

export function isLoopbackAddress(hostOrIp: string | undefined): boolean {
  if (!hostOrIp) return false;
  const h = hostOrIp.toLowerCase().trim();
  return h === '127.0.0.1' || h === '::1' || h === 'localhost' || h === '::ffff:127.0.0.1';
}

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Same-origin, curl, or server-to-server requests
  const extra = (process.env.SIGHTLINE_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.includes(origin)) return true;

  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

function safeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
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

async function enforceAdminOrLoopbackAccess(
  req: FastifyRequest,
  reply: FastifyReply,
  scopeLabel: string,
): Promise<void> {
  const configuredToken = process.env.SIGHTLINE_ADMIN_TOKEN?.trim();
  const bindHost = process.env.HOST ?? '127.0.0.1';

  if (configuredToken) {
    const candidate = getProvidedAdminToken(req);
    if (!candidate || !safeTokenMatch(candidate, configuredToken)) {
      return reply.code(401).send({
        error: `Unauthorized: valid SIGHTLINE_ADMIN_TOKEN required for ${scopeLabel}.`,
      });
    }
    return;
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
  return enforceAdminOrLoopbackAccess(req, reply, 'mutating endpoints');
}

/**
 * Guards benchmark read/data-access endpoints (runs, tasks, scenes, ground truth, exports, SSE):
 * - Allows zero-config loopback browsing on 127.0.0.1 when SIGHTLINE_ADMIN_TOKEN is unset.
 * - Fails closed with 401/403 whenever bound beyond loopback or when SIGHTLINE_ADMIN_TOKEN is enabled.
 */
export async function requireProtectedReadGuard(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  return enforceAdminOrLoopbackAccess(req, reply, 'benchmark data endpoints');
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
