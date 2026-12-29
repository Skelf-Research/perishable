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

  it('passes through a non-JSON upstream response with its status, body, and content type', async () => {
    const server = new PerishableServer({ openaiApiKey: 'test-key', port: 0 });
    const httpServer = await server.start();
    const realFetch = globalThis.fetch;
    try {
      const address = httpServer.address();
      if (!address || typeof address === 'string') throw new Error('expected a TCP address');
      const base = `http://127.0.0.1:${address.port}`;

      const sessionResponse = await realFetch(`${base}/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint: 'a'.repeat(60) }),
      });
      expect(sessionResponse.status).toBe(200);
      const { token } = (await sessionResponse.json()) as { token: string };

      const html = '<html><body>503 Service Unavailable</body></html>';
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith('https://api.openai.com')) {
          return new Response(html, {
            status: 503,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        return realFetch(input, init);
      });

      const response = await realFetch(`${base}/openai/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [] }),
      });
      expect(response.status).toBe(503);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(await response.text()).toBe(html);
    } finally {
      vi.unstubAllGlobals();
      await server.stop();
    }
  });

  it('still returns JSON upstream responses as JSON', async () => {
    const server = new PerishableServer({ openaiApiKey: 'test-key', port: 0 });
    const httpServer = await server.start();
    const realFetch = globalThis.fetch;
    try {
      const address = httpServer.address();
      if (!address || typeof address === 'string') throw new Error('expected a TCP address');
      const base = `http://127.0.0.1:${address.port}`;

      const sessionResponse = await realFetch(`${base}/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fingerprint: 'a'.repeat(60) }),
      });
      expect(sessionResponse.status).toBe(200);
      const { token } = (await sessionResponse.json()) as { token: string };

      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith('https://api.openai.com')) {
          return new Response(JSON.stringify({ id: 'chatcmpl-test' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return realFetch(input, init);
      });

      const response = await realFetch(`${base}/openai/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [] }),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('application/json');
      expect(await response.json()).toEqual({ id: 'chatcmpl-test' });
    } finally {
      vi.unstubAllGlobals();
      await server.stop();
    }
  });
});
