import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  corsHeadersFor,
  generateSessionId,
  generateSigningKey,
  resolveJwtSecret,
  verifyRequestSignature,
  JWT_SECRET_ENV,
} from '../../../dist/server/security';
import { signRequest, SIGNATURE_MAX_SKEW_MS } from '../../../dist/shared/signature';
import { PerishableClient } from '../../../dist/client/perishable-client';

describe('session IDs', () => {
  it('are 128-bit hex strings and do not repeat', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 1000; i++) {
      const id = generateSessionId();
      expect(id).toMatch(/^[0-9a-f]{32}$/);
      ids.add(id);
    }
    expect(ids.size).toBe(1000);
  });

  it('signing keys are long random strings', () => {
    const a = generateSigningKey();
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(a).not.toBe(generateSigningKey());
  });
});

describe('resolveJwtSecret', () => {
  const longSecret = 'x'.repeat(48);

  it('prefers the configured secret', () => {
    const warn = vi.fn();
    const result = resolveJwtSecret(longSecret, { [JWT_SECRET_ENV]: 'y'.repeat(48) }, warn);
    expect(result).toEqual({ secret: longSecret, source: 'options' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('falls back to the environment variable', () => {
    const warn = vi.fn();
    const result = resolveJwtSecret(undefined, { [JWT_SECRET_ENV]: longSecret }, warn);
    expect(result).toEqual({ secret: longSecret, source: 'environment' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('generates a random secret with a warning that does not include it', () => {
    const warn = vi.fn();
    const a = resolveJwtSecret(undefined, {}, warn);
    const b = resolveJwtSecret(undefined, {}, () => {});
    expect(a.source).toBe('generated');
    expect(a.secret.length).toBeGreaterThanOrEqual(64);
    expect(a.secret).not.toBe(b.secret);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain(a.secret);
  });

  it('warns about short configured secrets without printing them', () => {
    const warn = vi.fn();
    resolveJwtSecret('short-secret', {}, warn);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('short-secret');
  });
});

describe('corsHeadersFor', () => {
  it('echoes explicitly allowed origins with credentials', () => {
    const headers = corsHeadersFor('https://app.example.com', ['https://app.example.com']);
    expect(headers['Access-Control-Allow-Origin']).toBe('https://app.example.com');
    expect(headers['Access-Control-Allow-Credentials']).toBe('true');
    expect(headers['Vary']).toBe('Origin');
  });

  it('never echoes an arbitrary origin or allows credentials for "*"', () => {
    const headers = corsHeadersFor('https://other.example', ['*']);
    expect(headers['Access-Control-Allow-Origin']).toBe('*');
    expect(headers['Access-Control-Allow-Credentials']).toBeUndefined();
  });

  it('sends no CORS headers for origins that are not allowed', () => {
    expect(corsHeadersFor('https://other.example', ['https://app.example.com'])).toEqual({});
    expect(corsHeadersFor('https://other.example', [])).toEqual({});
    expect(corsHeadersFor(undefined, ['https://app.example.com'])).toEqual({});
  });
});

describe('request signatures', () => {
  const key = 'test-signing-key';
  const body = JSON.stringify({ model: 'gpt-4o-mini', fingerprint: 'fp' });

  it('verify when computed with the same key and request', async () => {
    const ts = Date.now().toString();
    const signature = await signRequest(key, 'POST', '/openai/chat/completions', ts, body);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    await expect(
      verifyRequestSignature({ signingKey: key, signature, method: 'POST', path: '/openai/chat/completions', timestamp: ts, body })
    ).resolves.toBe(true);
  });

  it('fail for a changed body, path, method, key or a stale timestamp', async () => {
    const ts = Date.now().toString();
    const signature = await signRequest(key, 'POST', '/openai/chat/completions', ts, body);
    const base = { signingKey: key, signature, method: 'POST', path: '/openai/chat/completions', timestamp: ts, body };
    await expect(verifyRequestSignature({ ...base, body: body + ' ' })).resolves.toBe(false);
    await expect(verifyRequestSignature({ ...base, path: '/openai/embeddings' })).resolves.toBe(false);
    await expect(verifyRequestSignature({ ...base, method: 'GET' })).resolves.toBe(false);
    await expect(verifyRequestSignature({ ...base, signingKey: 'other' })).resolves.toBe(false);
    await expect(verifyRequestSignature({ ...base, timestamp: undefined })).resolves.toBe(false);
    await expect(
      verifyRequestSignature({ ...base, now: Number(ts) + SIGNATURE_MAX_SKEW_MS + 1 })
    ).resolves.toBe(false);
  });
});

describe('PerishableClient request signing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends a signature the server-side verifier accepts', async () => {
    const signingKey = generateSigningKey();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      if (url.endsWith('/session')) {
        return new Response(
          JSON.stringify({ token: 't', sessionId: 's', expiresAt: Date.now() + 60_000, signingKey }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const client = new PerishableClient({
      proxyUrl: 'http://proxy.test',
      abusePreventionOptions: { requireUserInteraction: false, maxRetries: 0 },
    });
    await client.makeRequest('/openai/chat/completions', {
      method: 'POST',
      body: JSON.stringify({ model: 'gpt-4o-mini' }),
    });

    const request = calls.find((c) => c.url.endsWith('/openai/chat/completions'));
    expect(request).toBeDefined();
    const headers = request!.init.headers as Record<string, string>;
    await expect(
      verifyRequestSignature({
        signingKey,
        signature: headers['X-Request-Signature'] ?? '',
        method: 'POST',
        path: '/openai/chat/completions',
        timestamp: headers['X-Timestamp'],
        body: String(request!.init.body),
      })
    ).resolves.toBe(true);
  });
});
