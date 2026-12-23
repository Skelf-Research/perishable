import crypto from 'crypto';
import { SIGNATURE_MAX_SKEW_MS, signRequest } from '../shared/signature';

/** Environment variable read for the JWT secret when none is passed in options. */
export const JWT_SECRET_ENV = 'PERISHABLE_JWT_SECRET';

/** Minimum recommended JWT secret length (characters). */
export const MIN_JWT_SECRET_LENGTH = 32;

/** Generate an unguessable session ID (128 bits from the OS CSPRNG). */
export function generateSessionId(): string {
  return crypto.randomBytes(16).toString('hex');
}

/** Generate a random per-session request signing key (256 bits). */
export function generateSigningKey(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export interface ResolvedJwtSecret {
  secret: string;
  source: 'options' | 'environment' | 'generated';
}

/**
 * Pick the JWT secret: explicit option, then `PERISHABLE_JWT_SECRET`, otherwise
 * a random secret generated for this process (sessions then do not survive a
 * restart and are not shared between instances).
 */
export function resolveJwtSecret(
  configured: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  warn: (message: string) => void = console.warn
): ResolvedJwtSecret {
  const fromEnv = env[JWT_SECRET_ENV];
  const secret = configured || fromEnv;
  if (secret) {
    if (secret.length < MIN_JWT_SECRET_LENGTH) {
      warn(
        `Perishable: the JWT secret is shorter than ${MIN_JWT_SECRET_LENGTH} characters; use a long random value.`
      );
    }
    return { secret, source: configured ? 'options' : 'environment' };
  }
  warn(
    `Perishable: no JWT secret configured (sessionOptions.jwtSecret or ${JWT_SECRET_ENV}); ` +
      'generated a random secret for this process. Sessions will not survive a restart ' +
      'or work across multiple instances.'
  );
  return { secret: crypto.randomBytes(48).toString('base64url'), source: 'generated' };
}

/**
 * CORS response headers for a request from `origin`.
 *
 * - An origin listed explicitly in `allowedOrigins` is echoed back with
 *   `Access-Control-Allow-Credentials: true`.
 * - `'*'` in `allowedOrigins` allows any origin without credentials.
 * - Any other origin (or an empty list) gets no CORS headers.
 */
export function corsHeadersFor(
  origin: string | undefined,
  allowedOrigins: readonly string[]
): Record<string, string> {
  const common = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Origin, X-Requested-With, Content-Type, Accept, Authorization, X-Session-ID, X-Request-Signature, X-Timestamp',
  };
  if (origin && allowedOrigins.includes(origin)) {
    return {
      ...common,
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      Vary: 'Origin',
    };
  }
  if (allowedOrigins.includes('*')) {
    return { ...common, 'Access-Control-Allow-Origin': '*' };
  }
  return {};
}

/**
 * Verify a request signature produced by the client with `signRequest`.
 * Rejects missing or stale timestamps (more than 5 minutes off) and uses a
 * constant-time comparison.
 */
export async function verifyRequestSignature(params: {
  signingKey: string;
  signature: string;
  method: string;
  path: string;
  timestamp: string | undefined;
  body: string;
  now?: number;
}): Promise<boolean> {
  const { signingKey, signature, method, path, timestamp, body } = params;
  const now = params.now ?? Date.now();
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now - Number(timestamp)) > SIGNATURE_MAX_SKEW_MS) return false;

  const expected = await signRequest(signingKey, method, path, timestamp, body);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
