import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('Fingerprinter entropy collection', () => {
  it('registers listeners only once however many times it is called', async () => {
    const addEventListener = vi.fn();
    vi.stubGlobal('document', { addEventListener });

    const { Fingerprinter } = await import('../../../dist/client/fingerprint');
    Fingerprinter.initEntropyCollection();
    Fingerprinter.initEntropyCollection();
    Fingerprinter.initEntropyCollection();

    expect(addEventListener.mock.calls.map(([event]) => event)).toEqual(['mousemove', 'keydown']);
  });

  it('caps stored mouse and keyboard samples', async () => {
    const listeners: Record<string, (event: any) => void> = {};
    vi.stubGlobal('document', {
      addEventListener: (event: string, handler: (event: any) => void) => {
        listeners[event] = handler;
      },
    });

    const { Fingerprinter } = await import('../../../dist/client/fingerprint');
    Fingerprinter.initEntropyCollection();

    for (let i = 0; i < 250; i++) {
      listeners.mousemove?.({ clientX: i, clientY: i });
      listeners.keydown?.({ key: 'a' });
    }

    const internals = Fingerprinter as unknown as {
      mouseMovements: unknown[];
      keyPresses: unknown[];
    };
    expect(internals.mouseMovements).toHaveLength(200);
    expect(internals.mouseMovements[0]).toMatchObject({ x: 50, y: 50 });
    expect(internals.keyPresses).toHaveLength(200);
  });
});
