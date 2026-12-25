import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { environmentId, FakeApi, organizationId, token } from './fake-api.ts';

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

const withoutToken = { GRULA_TOKEN: undefined };

test('saves a token only after the API accepted it', async () => {
  api.on('GET /api/v1/identity/me', { status: 401 }, { body: { email: 'a@example.com', name: 'A' } }).on('GET /api/v1/pricing-version', { body: {} });

  assert.equal((await api.run(['auth', 'login'], { env: withoutToken, stdin: `${token}\n` })).exitCode, 3);
  assert.equal((await api.run(['pricing-version', 'get'], { env: withoutToken })).error?.code, 'token_missing');

  const login = await api.run(['auth', 'login'], { env: withoutToken, stdin: `\uFEFF${token}\r\n` });
  assert.equal(login.exitCode, 0);
  assert.doesNotMatch(login.output, /pip_/);
  assert.equal((await api.run(['pricing-version', 'get'], { env: withoutToken })).exitCode, 0);

  assert.equal((await api.run(['auth', 'logout'])).exitCode, 0);
  assert.doesNotMatch(readFileSync(join(api.folder, 'config.json'), 'utf8'), /pip_/);
});

test('a saved token is only sent to the API it was saved for', async () => {
  api.on('GET /api/v1/identity/me', { body: {} });
  await api.run(['auth', 'login'], { env: withoutToken, stdin: token });
  const result = await api.run(['pricing-version', 'get'], { env: { ...withoutToken, GRULA_API_URL: 'https://example.com' } });
  assert.equal(result.error?.code, 'token_missing');
});

test('a token is never taken as an option or argument', async () => {
  for (const args of [['drivers', 'list', '--token', token], ['auth', 'login', token]]) {
    const result = await api.run(args);
    assert.equal(result.exitCode, 2);
    assert.doesNotMatch(JSON.stringify(result.error), /pip_/);
  }
});

test('refuses plain http, except for localhost', async () => {
  const result = await api.run(['pricing-version', 'get'], { env: { GRULA_API_URL: 'http://api.grula.net' } });
  assert.equal(result.exitCode, 2);
});

test('auth status shows what the token can reach', async () => {
  api
    .withEnvironments({ id: environmentId, name: 'Production' })
    .on('GET /api/v1/identity/me', { body: { email: 'a@example.com', name: 'A' } })
    .on(`GET /api/v1/organizations/${organizationId}/memberships/mine`, { body: { role: 'Editor', permissions: [] } });
  const status = (await api.run(['auth', 'status'])).json as Record<string, unknown>;
  assert.equal(status.tokenFrom, 'GRULA_TOKEN');
  assert.deepEqual(status.organizations, [
    { id: organizationId, name: 'ACME', environments: [{ id: environmentId, name: 'Production' }], role: 'Editor' },
  ]);
});

test('config set, show and unset', async () => {
  await api.run(['config', 'set', 'environment', environmentId]);
  assert.equal(((await api.run(['config', 'show'])).json as { environment: string }).environment, environmentId);
  await api.run(['config', 'unset', 'environment']);
  assert.equal(((await api.run(['config', 'show'])).json as { environment: null }).environment, null);
  assert.equal((await api.run(['config', 'set', 'token', 'x'])).exitCode, 2);
});

test('commands, schema and skill work without a token', async () => {
  const env = withoutToken;
  assert.ok(((await api.run(['commands'], { env })).json as unknown[]).length > 100);

  const schema = (await api.run(['schema', 'price-lists', 'create'], { env })).json as { required: string[] };
  assert.deepEqual(schema.required, ['pricingPolicyDriverItems', 'pricingPolicyPrices']);
  assert.equal((await api.run(['schema', 'price-releases', 'get', '--response'], { env })).exitCode, 0);
  assert.equal((await api.run(['schema', 'drivers', 'list'], { env })).exitCode, 2);

  assert.match((await api.run(['skill'], { env })).output, /^---\nname: grula\n/);
});

test('help is available everywhere, and typos are explained', async () => {
  for (const args of [[], ['--help'], ['price-lists'], ['price-lists', '--help'], ['price-lists', 'get', '--help'], ['auth'], ['auth', 'login', '-h'], ['api', '--help']]) {
    const result = await api.run(args, { env: withoutToken });
    assert.equal(result.exitCode, 0, args.join(' '));
    assert.notEqual(result.output, '');
  }

  const typo = await api.run(['price-lists', 'show']);
  assert.equal(typo.exitCode, 2);
  assert.equal(typo.error?.hint, 'Run "grula price-lists --help".');
});

test('the skill mentions only commands that exist', async () => {
  const skill = (await api.run(['skill'])).output;
  const names = ((await api.run(['commands'])).json as { command: string }[]).map(({ command }) => command);
  const mentioned = [...skill.matchAll(/(?:^|`)grula ((?:[a-z][a-z-]*)(?: [a-z][a-z-]*)?)/gm)].map((match) => match[1]!);
  assert.ok(mentioned.length > 10);
  assert.deepEqual(mentioned.filter((text) => !names.some((name) => text === name || text.startsWith(`${name} `))), []);
});

test('runs as a real process', async () => {
  api.on('GET /api/v1/pricing-version', { status: 403 });
  const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
  const env = { ...process.env, GRULA_TOKEN: token, GRULA_API_URL: api.url, GRULA_CONFIG_DIR: api.folder, GRULA_ENVIRONMENT_ID: environmentId };
  const result = await new Promise<{ code: unknown; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [main, 'pricing-version', 'get'], { env }, (error, stdout, stderr) => resolve({ code: error?.code, stdout, stderr }));
  });
  assert.equal(result.code, 4);
  assert.equal(result.stdout, '');
  assert.equal((JSON.parse(result.stderr) as { error: { code: string } }).error.code, 'not_permitted');
});
