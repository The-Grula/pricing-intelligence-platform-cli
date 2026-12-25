import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ApiRequest } from './client.ts';
import { getBodySchema, getShape } from './command-shape.ts';
import { commands, type Effect, signedInOnlyOperations } from './commands.ts';
import { getConfigFile, isReadOnly, readConfig, requireUuid, type SavedConfig, writeConfig } from './config.ts';
import { CliError, ExitCode, invalidInput } from './errors.ts';
import type { components } from './generated/api.ts';
import { builtIns, getUsage } from './help.ts';
import { getText, InputReader, type OptionValues, parseOptions } from './input.ts';
import { getOutputFormat, writeValue } from './output.ts';
import { requireConfirmation } from './run-command.ts';
import type { Runtime } from './runtime.ts';
import { Session } from './session.ts';
import { matchOperation } from './spec.ts';

type SignedInUser = components['schemas']['SignedInUser'];
type MyMembership = components['schemas']['MyMembership'];

const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

export type BuiltIn = (args: string[], runtime: Runtime) => Promise<void>;

function requirePositionals(positionals: string[], count: number, usage: string): void {
  if (positionals.length !== count) {
    throw invalidInput(`Usage: ${usage}`);
  }
}

function createSession(runtime: Runtime, values: OptionValues): Session {
  const organization = getText(values, 'organization');
  const environment = getText(values, 'environment');
  return new Session(runtime, { ...(organization !== undefined && { organization }), ...(environment !== undefined && { environment }) });
}

async function logIn(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, {}, 'auth login');

  if (positionals.length > 0) {
    throw invalidInput('A token is never passed as an argument, because it would end up in logs. Pipe it in instead.');
  }

  if (runtime.isStdinInteractive) {
    throw invalidInput('Nothing is piped in.', { hint: 'PowerShell: Get-Clipboard | grula auth login. Bash: grula auth login < token-file.' });
  }

  const token = (await runtime.readStdin()).toString('utf8').replace(/^\uFEFF/, '').trim();

  if (!/^pip_\S+$/i.test(token)) {
    throw invalidInput('That is not a Personal Access Token. They start with "pip_".');
  }

  const session = new Session({ ...runtime, env: { ...runtime.env, GRULA_TOKEN: token } });
  const user = await session.client.getJson<SignedInUser>('/api/v1/identity/me');
  writeConfig(runtime.env, { ...session.config, login: { apiUrl: session.apiUrl, token } });
  writeValue(runtime, { user, apiUrl: session.apiUrl, savedTo: getConfigFile(runtime.env) }, getOutputFormat(values));
}

async function showStatus(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, {}, 'auth status');
  requirePositionals(positionals, 0, 'grula auth status');
  const session = createSession(runtime, values);
  const [user, organizations] = await Promise.all([
    session.client.getJson<SignedInUser>('/api/v1/identity/me'),
    session.listOrganizationsWithEnvironments(),
  ]);
  const withRoles = await Promise.all(
    organizations.map(async (organization) => ({
      ...organization,
      role: (await session.client.getJson<MyMembership>(`/api/v1/organizations/${organization.id}/memberships/mine`)).role,
    })),
  );

  writeValue(
    runtime,
    {
      user,
      apiUrl: session.apiUrl,
      tokenFrom: session.token.source,
      readOnly: isReadOnly(runtime.env),
      chosenOrganizationId: session.organizationId ?? null,
      chosenEnvironmentId: session.getChosenEnvironmentId() ?? null,
      organizations: withRoles,
    },
    getOutputFormat(values),
  );
}

async function logOut(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, {}, 'auth logout');
  requirePositionals(positionals, 0, 'grula auth logout');
  const { login, ...rest } = readConfig(runtime.env);

  if (login) {
    writeConfig(runtime.env, rest);
  }

  writeValue(runtime, { deleted: login !== undefined, note: 'The token still works until it is revoked in Grula under Settings.' }, getOutputFormat(values));
}

async function showConfig(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, {}, 'config show');
  requirePositionals(positionals, 0, 'grula config show');
  const { organization = null, environment = null, login } = readConfig(runtime.env);
  writeValue(
    runtime,
    { file: getConfigFile(runtime.env), organization, environment, savedLoginFor: login?.apiUrl ?? null },
    getOutputFormat(values),
  );
}

function requireSetting(name: string | undefined): 'organization' | 'environment' {
  if (name !== 'organization' && name !== 'environment') {
    throw invalidInput('The setting must be environment or organization.');
  }

  return name;
}

async function saveSetting(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, {}, 'config set');
  requirePositionals(positionals, 2, 'grula config set <environment|organization> <id>');
  const setting = requireSetting(positionals[0]);
  const id = requireUuid(positionals[1]!, `The ${setting}`);
  writeConfig(runtime.env, { ...readConfig(runtime.env), [setting]: id });
  writeValue(runtime, { [setting]: id }, getOutputFormat(values));
}

async function removeSetting(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, {}, 'config unset');
  requirePositionals(positionals, 1, 'grula config unset <environment|organization>');
  const setting = requireSetting(positionals[0]);
  const config: SavedConfig = readConfig(runtime.env);
  delete config[setting];
  writeConfig(runtime.env, config);
  writeValue(runtime, { [setting]: null }, getOutputFormat(values));
}

async function listCommands(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, {}, 'commands');
  requirePositionals(positionals, 0, 'grula commands');
  const list = [
    ...commands.map((definition) => ({
      command: definition.name,
      usage: getUsage(definition),
      summary: definition.summary,
      effect: definition.effect,
    })),
    ...builtIns.map(({ name, usage, summary }) => ({ command: name, usage, summary, effect: 'tool' })),
  ];
  writeValue(runtime, list, getOutputFormat(values));
}

async function showSchema(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(args, { response: { type: 'boolean' } }, 'schema');
  const name = positionals.join(' ');
  const definition = commands.find((command) => command.name === name);

  if (!definition) {
    throw invalidInput(`There is no command "${name}" with a schema.`, { hint: 'Run "grula commands".' });
  }

  const shape = getShape(definition);
  const schema = values.response ? shape.operation.response : getBodySchema(shape);

  if (!schema) {
    throw invalidInput(values.response ? `The API doesn't describe the response of "${name}".` : `"${name}" doesn't take a --file.`);
  }

  runtime.writeOutput(`${JSON.stringify(schema, null, 2)}\n`);
}

async function showSkill(args: string[], runtime: Runtime): Promise<void> {
  parseOptions(args, {}, 'skill');
  runtime.writeOutput(readFileSync(new URL('../skills/grula/SKILL.md', import.meta.url), 'utf8'));
}

function readApiPath(path: string, apiUrl: string): URL {
  const fullPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(apiUrl + fullPath);

  if (/\/\/|[\\%]/.test(url.pathname) || !url.pathname.toLowerCase().startsWith('/api/')) {
    throw invalidInput('The path must look like /api/v1/drivers, without encoded characters.');
  }

  return url;
}

function getApiEffect(method: string, path: string): { effect: Effect; acceptsIdempotencyKey: boolean } {
  const operation = matchOperation(method, path.replace(/\/$/, ''));
  const definition = commands.find((command) => command.operation === operation?.id);

  if (operation && signedInOnlyOperations.includes(operation.id)) {
    throw new CliError(ExitCode.NotPermitted, 'needs_signed_in_person', "This needs a signed-in person. A Personal Access Token can't do it.", {
      hint: 'Ask a person to do it in Grula.',
    });
  }

  if (definition?.returnsSecret) {
    throw invalidInput('This returns a secret, which would be printed.', { hint: `Use "grula ${definition.name}" instead.` });
  }

  return {
    effect: definition?.effect ?? (method === 'GET' ? 'read' : 'live-change'),
    acceptsIdempotencyKey: operation?.acceptsIdempotencyKey ?? false,
  };
}

async function callApi(args: string[], runtime: Runtime): Promise<void> {
  const { values, positionals } = parseOptions(
    args,
    { query: { type: 'string', multiple: true }, file: { type: 'string' }, 'idempotency-key': { type: 'string' } },
    'api',
  );
  requirePositionals(positionals, 2, 'grula api <method> <path> [--query name=value ...] [--file body.json]');
  const method = positionals[0]!.toUpperCase();

  if (!methods.includes(method)) {
    throw invalidInput(`The method must be one of ${methods.join(', ')}.`);
  }

  const session = createSession(runtime, values);
  const url = readApiPath(positionals[1]!, session.apiUrl);
  const { effect, acceptsIdempotencyKey } = getApiEffect(method, url.pathname);
  session.requireAllowed(effect);

  const query = [
    ...url.searchParams,
    ...([values.query ?? []].flat() as string[]).map((text): [string, string] => {
      const separator = text.indexOf('=');
      if (separator < 1) throw invalidInput(`--query ${text} must look like name=value.`);
      return [text.slice(0, separator), text.slice(separator + 1)];
    }),
  ];
  const file = getText(values, 'file');
  const idempotencyKey = getText(values, 'idempotency-key');
  const request: ApiRequest = {
    method,
    path: url.pathname,
    query,
    isRead: effect === 'read',
    ...(file && { body: await new InputReader(runtime).readJsonObject(file, '--file') }),
    ...(session.organizationId && { organizationId: session.organizationId }),
    ...((idempotencyKey ?? acceptsIdempotencyKey) && {
      idempotencyKey: idempotencyKey ? requireUuid(idempotencyKey, '--idempotency-key') : randomUUID(),
    }),
  };

  if (effect === 'live-change') {
    requireConfirmation(session, request, values.yes === true);
  }

  const response = await session.client.send(request);

  if (response.bytes.length === 0) {
    return;
  }

  if (response.isJson && getOutputFormat(values) === 'table') {
    writeValue(runtime, JSON.parse(response.bytes.toString('utf8')), 'table');
    return;
  }

  runtime.writeOutput(response.isJson ? `${response.bytes.toString('utf8')}\n` : response.bytes);
}

export const builtInCommands: Record<string, BuiltIn> = {
  'auth login': logIn,
  'auth status': showStatus,
  'auth logout': logOut,
  'config show': showConfig,
  'config set': saveSetting,
  'config unset': removeSetting,
  commands: listCommands,
  schema: showSchema,
  skill: showSkill,
  api: callApi,
};
