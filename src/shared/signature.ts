/**
 * Request signing shared by the client and the server.
 *
 * Both sides compute HMAC-SHA256 over the same canonical string with the
 * per-session signing key returned by `POST /session`, using the Web Crypto
 * API (available in browsers and in Node.js 18+).
 */

/** Maximum allowed clock difference for a signed request (5 minutes). */
export const SIGNATURE_MAX_SKEW_MS = 5 * 60 * 1000;

/**
 * Build the canonical string that is signed.
 *
 * @param method HTTP method, e.g. "POST"
 * @param path Request path including the query string, e.g. "/openai/chat/completions"
 * @param timestamp Milliseconds since the epoch, as sent in `X-Timestamp`
 * @param body The exact request body string sent on the wire ("" for none)
 */
export function canonicalRequestString(
  method: string,
  path: string,
  timestamp: string,
  body: string
): string {
  return `${method.toUpperCase()}\n${path}\n${timestamp}\n${body}`;
}

function getSubtle(): SubtleCrypto {
  const subtle = (globalThis as any).crypto?.subtle as SubtleCrypto | undefined;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is not available in this environment');
  }
  return subtle;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Compute the hex-encoded HMAC-SHA256 signature of a request.
 */
export async function signRequest(
  signingKey: string,
  method: string,
  path: string,
  timestamp: string,
  body: string
): Promise<string> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const key = await subtle.importKey(
    'raw',
    encoder.encode(signingKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await subtle.sign(
    'HMAC',
    key,
    encoder.encode(canonicalRequestString(method, path, timestamp, body))
  );
  return toHex(mac);
}
