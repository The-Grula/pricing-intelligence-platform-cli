import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CliError, ExitCode, invalidInput } from './errors.ts';
import type { Runtime } from './runtime.ts';
import { isUuid } from './validation.ts';

const defaultApiUrl = 'https://api.grula.net';
const localHosts = ['localhost', '127.0.0.1', '[::1]'];

export interface SavedConfig {
  organization?: string;
  environment?: string;
  login?: { apiUrl: string; token: string };
}

export function getConfigFile(env: Runtime['env']): string {
  if (env.GRULA_CONFIG_DIR) return join(env.GRULA_CONFIG_DIR, 'config.json');
  if (process.platform === 'win32' && env.APPDATA) return join(env.APPDATA, 'grula', 'config.json');
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'grula', 'config.json');
}

export function readConfig(env: Runtime['env']): SavedConfig {
  const file = getConfigFile(env);
  let text: string;

  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw invalidInput(`The config file ${file} can't be read.`);
  }

  try {
    return JSON.parse(text) as SavedConfig;
  } catch {
    throw invalidInput(`The config file ${file} is not valid JSON.`, { hint: 'Fix or delete the file.' });
  }
}

export function writeConfig(env: Runtime['env'], config: SavedConfig): void {
  const file = getConfigFile(env);
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function getApiUrl(env: Runtime['env']): string {
  const value = env.GRULA_API_URL || defaultApiUrl;

  if (!URL.canParse(value)) {
    throw invalidInput('GRULA_API_URL is not a valid address.');
  }

  const url = new URL(value);

  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localHosts.includes(url.hostname))) {
    throw invalidInput('GRULA_API_URL must use https. Plain http is allowed only for localhost.');
  }

  return url.origin;
}

export interface Token {
  value: string;
  source: 'GRULA_TOKEN' | 'saved login';
}

export function getToken(env: Runtime['env'], config: SavedConfig): Token {
  if (env.GRULA_TOKEN) {
    return { value: env.GRULA_TOKEN.trim(), source: 'GRULA_TOKEN' };
  }

  const apiUrl = getApiUrl(env);

  if (config.login?.apiUrl === apiUrl) {
    return { value: config.login.token, source: 'saved login' };
  }

  throw new CliError(ExitCode.NotSignedIn, 'token_missing', `There is no Personal Access Token for ${apiUrl}.`, {
    hint: 'Set GRULA_TOKEN, or pipe a token into "grula auth login". A person creates tokens in Grula under Settings.',
  });
}

export function isReadOnly(env: Runtime['env']): boolean {
  return !['', '0', 'false'].includes((env.GRULA_READ_ONLY ?? '').trim().toLowerCase());
}

export function requireUuid(value: string, name: string): string {
  if (!isUuid(value)) {
    throw invalidInput(`${name} must be a UUID.`);
  }

  return value;
}
