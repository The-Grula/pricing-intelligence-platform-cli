import { readFileSync } from 'node:fs';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import { invalidInput } from './errors.ts';
import type { Runtime } from './runtime.ts';

export type OptionValues = Record<string, string | boolean | (string | boolean)[] | undefined>;
export type OptionTypes = NonNullable<ParseArgsConfig['options']>;

export const globalOptions: OptionTypes = {
  environment: { type: 'string' },
  organization: { type: 'string' },
  output: { type: 'string' },
  yes: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

export function parseOptions(args: string[], options: OptionTypes, commandName: string): { values: OptionValues; positionals: string[] } {
  try {
    const { values, positionals } = parseArgs({
      args,
      options: { ...globalOptions, ...options },
      allowPositionals: true,
      allowNegative: true,
      strict: true,
    });
    return { values: values as OptionValues, positionals };
  } catch (error) {
    const message = (error as Error).message;
    throw invalidInput(args.includes('--token') ? 'A token is never passed as an option, because it would end up in logs.' : message, {
      hint: args.includes('--token') ? 'Set GRULA_TOKEN, or pipe the token into "grula auth login".' : `Run "grula ${commandName} --help".`,
    });
  }
}

export function getText(values: OptionValues, name: string): string | undefined {
  const value = values[name];
  return typeof value === 'string' ? value : undefined;
}

export class InputReader {
  readonly #runtime: Runtime;
  #stdinUser: string | undefined;

  constructor(runtime: Runtime) {
    this.#runtime = runtime;
  }

  async readText(path: string, optionName: string): Promise<string> {
    const bytes = path === '-' ? await this.#readStdin(optionName) : this.#readFile(path, optionName);

    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw invalidInput(`${optionName} is not UTF-8 text.`, { hint: 'In Excel, save it as "CSV UTF-8 (Comma delimited)".' });
    }
  }

  async readJsonObject(path: string, optionName: string): Promise<Record<string, unknown>> {
    const text = await this.readText(path, optionName);
    let value: unknown;

    try {
      value = JSON.parse(text);
    } catch (error) {
      throw invalidInput(`${optionName} is not valid JSON: ${(error as Error).message}`);
    }

    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw invalidInput(`${optionName} must contain a JSON object.`);
    }

    return value as Record<string, unknown>;
  }

  async #readStdin(optionName: string): Promise<Buffer> {
    if (this.#stdinUser) {
      throw invalidInput(`${this.#stdinUser} and ${optionName} can't both read from stdin.`);
    }

    if (this.#runtime.isStdinInteractive) {
      throw invalidInput(`${optionName} reads from stdin, but nothing is piped in.`);
    }

    this.#stdinUser = optionName;
    return this.#runtime.readStdin();
  }

  #readFile(path: string, optionName: string): Buffer {
    try {
      return readFileSync(path);
    } catch (error) {
      throw invalidInput(`${optionName}: ${path} can't be read (${(error as NodeJS.ErrnoException).code}).`);
    }
  }
}
