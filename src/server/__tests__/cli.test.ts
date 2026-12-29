import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveOptions } from '../../../dist/server/cli';

describe('perishable-proxy CLI', () => {
  it('reports the package.json version', () => {
    const root = process.cwd();
    const version = (
      JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }
    ).version;
    const output = execFileSync(
      process.execPath,
      [path.join(root, 'dist', 'server', 'cli.js'), '--version'],
      { encoding: 'utf8' }
    ).trim();
    expect(output).toBe(version);
  });

  it('prefers the CLI API key over the environment and config file', () => {
    const resolved = resolveOptions(
      { openaiApiKey: 'sk-cli' },
      { OPENAI_API_KEY: 'sk-env' },
      { openaiApiKey: 'sk-config' }
    );
    expect(resolved.openaiApiKey).toBe('sk-cli');
  });

  it('prefers the environment API key over the config file', () => {
    const resolved = resolveOptions(
      {},
      { OPENAI_API_KEY: 'sk-env' },
      { openaiApiKey: 'sk-config' }
    );
    expect(resolved.openaiApiKey).toBe('sk-env');
  });

  it('prefers the CLI base URL over the environment and config file', () => {
    const resolved = resolveOptions(
      { openaiBaseUrl: 'https://cli.example/v1' },
      { OPENAI_BASE_URL: 'https://env.example/v1' },
      { openaiBaseUrl: 'https://config.example/v1' }
    );
    expect(resolved.openaiBaseUrl).toBe('https://cli.example/v1');
  });

  it('prefers the environment base URL over the config file', () => {
    const resolved = resolveOptions(
      {},
      { OPENAI_BASE_URL: 'https://env.example/v1' },
      { openaiBaseUrl: 'https://config.example/v1' }
    );
    expect(resolved.openaiBaseUrl).toBe('https://env.example/v1');
  });
});
