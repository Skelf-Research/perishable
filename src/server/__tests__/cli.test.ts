import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

describe('perishable-proxy CLI', () => {
  it('reports the package.json version', () => {
    const root = process.cwd();
    const version = (
      JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
        version: string;
      }
    ).version;
    const output = execFileSync(
      process.execPath,
      [path.join(root, 'dist', 'server', 'cli.js'), '--version'],
      { encoding: 'utf8' }
    ).trim();
    expect(output).toBe(version);
  });
});

describe('invalid proxy ports', () => {
  it.each([
    ['cli', ['--port', 'abc'], 'abc'],
    ['cli', ['--port', '30OO'], '30OO'],
    ['main', [], '70000'],
  ] as const)('reports a concise error from %s', (entry, args, port) => {
    const result = spawnSync(
      process.execPath,
      [path.join('dist', 'server', entry + '.js'), ...args],
      {
        encoding: 'utf8',
        env: { ...process.env, PORT: port, OPENAI_API_KEY: 'test' },
        timeout: 5000,
      }
    );

    expect(result.status).toBe(1);
    expect(result.stderr.trim()).toBe(
      `Invalid port "${port}": expected an integer between 1 and 65535.`
    );
  });
});
