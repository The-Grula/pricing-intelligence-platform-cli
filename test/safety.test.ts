import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { getShape } from '../src/command-shape.ts';
import { commands } from '../src/commands.ts';
import { environmentId, FakeApi, itemId } from './fake-api.ts';

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

test('a change to live prices without --yes sends nothing and shows the request', async () => {
  const result = await api.run(['drivers', 'create', '--name', 'Region']);
  assert.equal(result.exitCode, 8);
  assert.deepEqual(result.error?.request, { method: 'POST', url: `${api.url}/api/v1/drivers`, body: { name: 'Region', environmentId } });
  assert.equal(api.requests.length, 0);
});

test('the shown request leaves out the content of a Price File', async () => {
  const file = join(api.folder, 'prices.csv');
  writeFileSync(file, 'Product;Price');
  const result = await api.run(['price-files', 'import', '--csv-file', file, '--effective-from', '2027-01-01', '--pricing-version', '7']);
  assert.equal(result.exitCode, 8);
  assert.equal((result.error?.request as { body: { csv: string } }).body.csv, '(13 characters)');
});

test('exactly the commands that change live prices ask for --yes', () => {
  const others = commands.filter(({ effect }) => effect === 'change').map(({ name }) => name.split(' ')[0]);
  assert.deepEqual([...new Set(others)], ['price-releases', 'price-tests', 'pricing-simulator-items', 'sales-checks', 'sales-lines', 'discrepancy-cases', 'rebate-agreements', 'rebate-settlements', 'alert-rules', 'webhook-endpoints']);
  const liveReleaseSteps = commands.filter(({ name, effect }) => name.startsWith('price-releases') && effect === 'live-change');
  assert.deepEqual(liveReleaseSteps.map(({ name }) => name), ['price-releases publish', 'price-releases undo']);
});

test('read-only mode refuses every change, also through the api command', async () => {
  const env = { GRULA_READ_ONLY: '1' };

  for (const definition of commands.filter(({ effect }) => effect !== 'read')) {
    const result = await api.run([...definition.name.split(' '), ...getShape(definition).positionals.map(() => itemId), '--yes'], { env });
    assert.equal(result.error?.code, 'read_only', definition.name);
  }

  for (const [method, path] of [['POST', '/api/v1/drivers'], ['post', '/API/v1/Drivers/'], ['PUT', '/api/v1/something-new'], ['DELETE', `/api/v1/alert-rules/${itemId}`]] as const) {
    const result = await api.run(['api', method, path, '--yes'], { env });
    assert.equal(result.error?.code, 'read_only', `${method} ${path}`);
  }

  assert.equal(api.requests.length, 0);

  api.on('POST /api/v1/price', { body: {} });
  assert.equal((await api.run(['prices', 'get', '--driver', 'Product=A', '--currency', 'EUR'], { env })).exitCode, 0);
});

test('approving, publishing and undoing need the version that was reviewed', async () => {
  for (const step of ['approve', 'publish', 'undo']) {
    const result = await api.run(['price-releases', step, itemId, '--yes']);
    assert.equal(result.exitCode, 2, step);
    assert.ok('--version (version)' in (result.error?.fields as object), step);
  }

  assert.equal(api.requests.length, 0);

  api.on(`POST /api/v1/price-releases/${itemId}/approve`, { body: itemId });
  assert.equal((await api.run(['price-releases', 'approve', itemId, '--version', 'AAA='])).exitCode, 0);
  assert.deepEqual(api.requests[0]?.body, { version: 'AAA=', environmentId });
});

test('accepting differences needs the version that was reviewed', async () => {
  const path = `/api/v1/price-releases/${itemId}/price-tests/accept`;
  api.on(`POST ${path}`, { body: itemId });
  const file = join(api.folder, 'differences.json');
  const differences = [{ priceTestId: itemId, from: '2027-01-01', to: '2027-06-30', expectedNetPrice: 95.5, proposedNetPrice: 99 }];
  writeFileSync(file, JSON.stringify({ differences }));
  const args = ['price-releases', 'accept-differences', itemId, '--reason', 'Agreed', '--file', file];

  const refused = await api.run(args);
  assert.equal(refused.exitCode, 2);
  assert.ok('--version (version)' in (refused.error?.fields as object));
  assert.equal(api.requests.length, 0);

  assert.equal((await api.run([...args, '--version', 'AAA='])).exitCode, 0);
  assert.deepEqual(api.requests[0]?.body, { version: 'AAA=', reason: 'Agreed', differences, environmentId });
});

test('withdrawing an acceptance fetches the current version', async () => {
  const path = `/api/v1/price-releases/${itemId}`;
  api.on(`GET ${path}`, { body: { version: 'AA+/=' } }).on(`DELETE ${path}/price-tests/accept`, { body: itemId });
  const result = await api.run(['price-releases', 'withdraw-acceptance', itemId, '--price-test-id', itemId, '--from', '2027-01-01']);
  assert.equal(result.exitCode, 0, JSON.stringify(result.error));
  assert.deepEqual(Object.fromEntries(api.requests[1]?.query ?? []), { priceTestId: itemId, from: '2027-01-01', environmentId, version: 'AA+/=' });
});

test('draft steps fetch the current version themselves', async () => {
  api
    .on(`GET /api/v1/price-releases/${itemId}`, { body: { version: 'AA+/=' } })
    .on(`POST /api/v1/price-releases/${itemId}/submit`, { body: itemId })
    .on(`DELETE /api/v1/price-releases/${itemId}`, { body: itemId });

  assert.equal((await api.run(['price-releases', 'submit', itemId])).exitCode, 0);
  assert.deepEqual(api.requests[1]?.body, { version: 'AA+/=', environmentId });

  assert.equal((await api.run(['price-releases', 'delete', itemId])).exitCode, 0);
  assert.equal(api.requests[3]?.query.get('version'), 'AA+/=');

  await api.run(['price-releases', 'submit', itemId, '--version', 'BBB=']);
  assert.deepEqual(api.requests[4]?.body, { version: 'BBB=', environmentId });
});

test('a webhook secret goes to a new file and is never printed', async () => {
  const file = join(api.folder, 'secret');
  api.on('POST /api/v1/webhook-endpoints', { status: 201, body: { endpoint: { id: itemId }, secret: 'whsec_x' } });
  const args = ['webhook-endpoints', 'create', '--url', 'https://example.com/hook'];

  assert.equal((await api.run(args)).exitCode, 2);
  const result = await api.run([...args, '--secret-file', file]);
  assert.deepEqual(result.json, { endpoint: { id: itemId }, secretFile: file });
  assert.equal(readFileSync(file, 'utf8'), 'whsec_x');

  assert.equal((await api.run([...args, '--secret-file', file])).exitCode, 2);
  assert.equal(readFileSync(file, 'utf8'), 'whsec_x');
  assert.equal(api.requests.length, 1);
});

test('a failed webhook request leaves no secret file behind', async () => {
  const file = join(api.folder, 'secret');
  api.on(`POST /api/v1/webhook-endpoints/${itemId}/rotate-secret`, { status: 403 });
  assert.equal((await api.run(['webhook-endpoints', 'rotate-secret', itemId, '--secret-file', file])).exitCode, 4);
  assert.equal(existsSync(file), false);
});

test('the api command follows the same rules', async () => {
  const secret = await api.run(['api', 'POST', `/api/v1/webhook-endpoints/${itemId}/Rotate-Secret/`, '--yes']);
  assert.match(String(secret.error?.message), /secret/);

  const signedIn = await api.run(['api', 'GET', '/api/v1/personal-access-tokens']);
  assert.equal(signedIn.error?.code, 'needs_signed_in_person');

  for (const path of ['/api/v1/%77ebhook-endpoints', '/api/v1//webhook-endpoints', 'https://example.com/api/v1/drivers', '/hc']) {
    assert.equal((await api.run(['api', 'POST', path, '--yes'])).exitCode, 2, path);
  }

  assert.equal((await api.run(['api', 'POST', '/api/v1/something-new'])).exitCode, 8);
  assert.equal((await api.run(['api', 'POST', '/api/v1/x/../webhook-endpoints', '--yes'])).exitCode, 2);
  assert.equal(api.requests.length, 0);
});

test('the api command sends requests', async () => {
  api.on('GET /api/v1/drivers', { body: { items: [] } }).on('POST /api/v1/drivers', { status: 201, body: itemId });
  const file = join(api.folder, 'body.json');
  writeFileSync(file, '{"name":"Region"}');

  await api.run(['api', 'get', 'api/v1/drivers?pageIndex=1', '--query', 'search=a=b']);
  assert.equal(api.requests[0]?.query.toString(), 'pageIndex=1&search=a%3Db');

  await api.run(['api', 'POST', '/api/v1/drivers', '--file', file, '--yes']);
  assert.deepEqual(api.requests[1]?.body, { name: 'Region' });
  assert.match(String(api.requests[1]?.headers['x-idempotency-key']), /^[0-9a-f-]{36}$/);
});
