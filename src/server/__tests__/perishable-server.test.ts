import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PerishableServer } from '../../../dist/server/perishable-server';

describe('PerishableServer', () => {
  it('should create a server instance', () => {
    const server = new PerishableServer({
      openaiApiKey: 'test-key'
    });
    
    expect(server).toBeInstanceOf(PerishableServer);
  });
  
  it('should have default rate limit options', () => {
    const server = new PerishableServer({
      openaiApiKey: 'test-key'
    });
    
    // Note: We can't easily test private properties
    // In a real test, we would test behavior instead
    expect(server).toBeDefined();
  });
  
  it('should allow custom rate limit options', () => {
    const server = new PerishableServer({
      openaiApiKey: 'test-key',
      rateLimitOptions: {
        points: 50,
        duration: 30,
        blockDuration: 30
      }
    });
    
    expect(server).toBeDefined();
  });
  
  it('should allow custom client validation options', () => {
    const server = new PerishableServer({
      openaiApiKey: 'test-key',
      clientValidationOptions: {
        enableFingerprintValidation: false,
        maxSessionsPerFingerprint: 10,
        enableEntropyValidation: false,
        minEntropyThreshold: 100
      }
    });
    
    expect(server).toBeDefined();
  });
  
  it('should allow custom session options', () => {
    const server = new PerishableServer({
      openaiApiKey: 'test-key',
      sessionOptions: {
        timeout: 60 * 60 * 1000 // 1 hour
      }
    });
    
    expect(server).toBeDefined();
  });
  
  it('should allow custom security options', () => {
    const server = new PerishableServer({
      openaiApiKey: 'test-key',
      securityOptions: {
        enableCORS: false,
        allowedOrigins: ['https://example.com']
      }
    });
    
    expect(server).toBeDefined();
  });

  it('starts on an ephemeral port, serves /health, and stops cleanly', async () => {
    const server = new PerishableServer({ openaiApiKey: 'test-key', port: 0 });
    const httpServer = await server.start();
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('expected a TCP address');

    const response = await fetch(`http://127.0.0.1:${address.port}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ok' });

    await server.stop();
    expect(httpServer.listening).toBe(false);
  });

  it('returns Retry-After on rate-limited responses', async () => {
    const server = new PerishableServer({
      openaiApiKey: 'test-key',
      port: 0,
      rateLimitOptions: { points: 1, duration: 60 },
    });
    const httpServer = await server.start();
    try {
      const address = httpServer.address();
      if (!address || typeof address === 'string') throw new Error('expected a TCP address');
      const url = `http://127.0.0.1:${address.port}/health`;

      const first = await fetch(url);
      expect(first.status).toBe(200);

      const second = await fetch(url);
      expect(second.status).toBe(429);
      const retryAfter = second.headers.get('retry-after');
      expect(retryAfter).toMatch(/^[0-9]+$/);
      const seconds = Number(retryAfter);
      expect(Number.isInteger(seconds)).toBe(true);
      expect(seconds).toBeGreaterThan(0);
      expect(seconds).toBeLessThanOrEqual(60);
    } finally {
      await server.stop();
    }
  });

  it('forwards /openai requests to the upstream without duplicating the prefix', async () => {
    const server = new PerishableServer({ openaiApiKey: 'test-key', port: 0 });
    const httpServer = await server.start();
    try {
      const address = httpServer.address();
      if (!address || typeof address === 'string') throw new Error('expected a TCP address');
      const base = `http://127.0.0.1:${address.port}`;

      const sessionResponse = await fetch(`${base}/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint: 'a'.repeat(60) }),
      });
      expect(sessionResponse.status).toBe(200);
      const { token } = (await sessionResponse.json()) as { token: string };

      const realFetch = globalThis.fetch;
      const upstreamUrls: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith('https://api.openai.com')) {
          upstreamUrls.push(url);
          return new Response(JSON.stringify({ id: 'chatcmpl-test' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return realFetch(input, init);
      });

      try {
        const response = await fetch(`${base}/openai/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ model: 'gpt-4o-mini', messages: [] }),
        });
        expect(response.status).toBe(200);
        expect(upstreamUrls).toEqual(['https://api.openai.com/v1/chat/completions']);
      } finally {
        fetchSpy.mockRestore();
      }
    } finally {
      await server.stop();
    }
  });
});