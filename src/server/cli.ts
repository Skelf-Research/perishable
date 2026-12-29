#!/usr/bin/env node

import { PerishableServer, PerishableServerOptions } from './perishable-server';
import fs from 'fs';
import path from 'path';
import { Command } from 'commander';

export interface CliOptions {
  config?: string;
  port?: string;
  openaiApiKey?: string;
  openaiBaseUrl?: string;
}

export interface ResolvedOptions extends Omit<PerishableServerOptions, 'openaiApiKey' | 'openaiBaseUrl'> {
  openaiApiKey?: string;
  openaiBaseUrl?: string;
}

export function resolveOptions(
  cliOptions: CliOptions,
  env: NodeJS.ProcessEnv,
  fileConfig: Partial<PerishableServerOptions>
): ResolvedOptions {
  const resolved: ResolvedOptions = { ...fileConfig };

  const openaiApiKey =
    cliOptions.openaiApiKey ||
    env.OPENAI_API_KEY ||
    fileConfig.openaiApiKey;

  if (openaiApiKey) {
    resolved.openaiApiKey = openaiApiKey;
  } else {
    delete resolved.openaiApiKey;
  }

  const openaiBaseUrl =
    cliOptions.openaiBaseUrl ||
    env.OPENAI_BASE_URL ||
    fileConfig.openaiBaseUrl;

  if (openaiBaseUrl) {
    resolved.openaiBaseUrl = openaiBaseUrl;
  } else {
    delete resolved.openaiBaseUrl;
  }

  if (cliOptions.port) {
    resolved.port = parseInt(cliOptions.port, 10);
  }

  return resolved;
}

const packageJson = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')
) as { version: string };

// Initialize commander
const program = new Command();

program
  .name('perishable-proxy')
  .description('CLI to run the Perishable proxy server')
  .version(packageJson.version)
  .option('-c, --config <path>', 'Path to configuration file')
  .option('-p, --port <number>', 'Port to run the server on')
  .option('--openai-api-key <key>', 'OpenAI API key')
  .option('--openai-base-url <url>', 'OpenAI API base URL')
  .action(async (options: CliOptions) => {
    let fileConfig: Partial<PerishableServerOptions> = {};
    
    // Determine config file path
    let configPath = '';
    if (options.config) {
      configPath = path.resolve(options.config);
    } else {
      // Check for default config file in current directory
      const defaultConfigPath = path.join(process.cwd(), 'perishable.config.json');
      if (fs.existsSync(defaultConfigPath)) {
        configPath = defaultConfigPath;
      }
    }
    
    // Load configuration from file if found
    if (configPath) {
      try {
        const configFile = fs.readFileSync(configPath, 'utf8');
        fileConfig = JSON.parse(configFile);
        console.log(`Loaded configuration from ${configPath}`);
      } catch (error) {
        console.error(`Error loading config file: ${error}`);
        process.exit(1);
      }
    }
    
    // Resolve precedence: CLI flag, then environment, then config file
    const config = resolveOptions(options, process.env, fileConfig);
    
    if (!config.openaiApiKey) {
      console.error('OpenAI API key is required. Provide it via --openai-api-key, OPENAI_API_KEY environment variable, or in the config file.');
      process.exit(1);
    }
    
    // Create and start the server
    const server = new PerishableServer({
      ...config,
      openaiApiKey: config.openaiApiKey
    });
    
    server.start();
  });

if (require.main === module) {
  program.parse();
}
