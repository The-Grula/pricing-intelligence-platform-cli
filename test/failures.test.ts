import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { FakeApi, itemId } from './fake-api.ts';

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

const createDriver = ['drivers', 'create', '--name', 'Region', '--yes'];
const createEndpoint = ['webhook-endpoints', 'test', itemId];

test('maps API answers to exit codes', async () => {
  const cases: [number, number, string][] = [
    [400, 2, 'invalid_input'],
    [401, 3, 'token_rejected'],
    [403, 4, 'not_permitted'],
    [404, 5, 'not_found'],
    [409, 6, 'conflict'],
    [500, 1, 'api_error'],
    [503, 7, 'unavailable'],
  ];

  for (const [status, exitCode, code] of cases) {
    api.on(`GET /api/v1/drivers/${itemId}`, { status });
    const result = await api.run(['drivers', 'get', itemId]);
    assert.equal(result.exitCode, exitCode, String(status));
    assert.equal(result.error?.code, code);
    assert.equal(result.output, '');
  }
});

test('keeps what the API says about a problem', async () => {
  api.on('POST /api/v1/drivers', {
    status: 409,
    body: { title: 'Pricing Policy Conflict', detail: 'Already there.', status: 409, code: 'pricing_policy_conflict', conflicts: [1] },
    headers: { 'X-Correlation-ID': 'abc' },
  });
  const { error } = await api.run(createDriver);
  assert.equal(error?.code, 'pricing_policy_conflict');
  assert.equal(error?.message, 'Already there.');
  assert.deepEqual(error?.details, { conflicts: [1] });
  assert.equal(error?.correlationId, 'abc');

  api.on('POST /api/v1/drivers', { status: 400, body: { title: 'Validation Error', status: 400, errors: { Name: ['Too long.'] } } });
  assert.deepEqual((await api.run(createDriver)).error?.fields, { Name: ['Too long.'] });
});

test('repeats a change with the same idempotency key', async () => {
  api.on('POST /api/v1/drivers', { disconnect: true }, { status: 503 }, { status: 201, body: itemId });
  assert.equal((await api.run(createDriver)).exitCode, 0);
  const keys = api.requests.map(({ headers }) => headers['x-idempotency-key']);
  assert.equal(keys.length, 3);
  assert.equal(new Set(keys).size, 1);
  assert.deepEqual(api.delays, [500, 1000]);
});

test('waits while an earlier attempt is still being processed, but not on a real conflict', async () => {
  api.on('POST /api/v1/drivers', { status: 409, body: { detail: 'Request x is already being processed. Retry later.' } }, { status: 201, body: itemId });
  assert.equal((await api.run(createDriver)).exitCode, 0);

  api.on('POST /api/v1/drivers', { status: 409, body: { detail: 'Changed by someone else.' } });
  const before = api.requests.length;
  assert.equal((await api.run(createDriver)).exitCode, 6);
  assert.equal(api.requests.length, before + 1);
});

test('gives up with the key needed to repeat the change', async () => {
  api.on('POST /api/v1/drivers', { status: 503 });
  const { error, exitCode } = await api.run([...createDriver, '--idempotency-key', itemId]);
  assert.equal(exitCode, 7);
  assert.equal(error?.retryable, true);
  assert.equal(error?.idempotencyKey, itemId);
  assert.equal(api.requests.length, 4);
});

test('never repeats a change that has no idempotency key', async () => {
  for (const response of [{ disconnect: true } as const, { status: 502 }]) {
    const before = api.requests.length;
    api.on(`POST /api/v1/webhook-endpoints/${itemId}/test`, response);
    const { error, exitCode } = await api.run(createEndpoint);
    assert.equal(exitCode, 7);
    assert.equal(error?.retryable, false);
    assert.equal(error?.outcomeUnknown, true);
    assert.equal(api.requests.length, before + 1);
  }
});

test('honours Retry-After, but does not wait for minutes', async () => {
  api.on(`GET /api/v1/drivers/${itemId}`, { status: 429, headers: { 'Retry-After': '3' } }, { body: {} });
  assert.equal((await api.run(['drivers', 'get', itemId])).exitCode, 0);
  assert.deepEqual(api.delays, [3000]);

  api.on(`GET /api/v1/drivers/${itemId}`, { status: 429, headers: { 'Retry-After': '55' } });
  const { error, exitCode } = await api.run(['drivers', 'get', itemId]);
  assert.equal(exitCode, 7);
  assert.equal(error?.retryAfterSeconds, 55);
  assert.equal(api.delays.length, 1);
});

test('tells a switched-off feature from a missing item', async () => {
  api.on('GET /api/v1/price-releases/availability', { body: { enabled: false } });
  assert.equal((await api.run(['price-releases', 'get', itemId])).error?.code, 'feature_off');
  assert.equal((await api.run(['price-releases', 'submit', itemId])).error?.code, 'feature_off');

  api.on('GET /api/v1/price-releases/availability', { body: { enabled: true } });
  const result = await api.run(['price-releases', 'get', itemId]);
  assert.equal(result.exitCode, 5);
  assert.equal(result.error?.code, 'not_found');
});

test('does not follow redirects', async () => {
  api.on(`GET /api/v1/drivers/${itemId}`, { status: 302, headers: { Location: 'https://example.com' } });
  assert.equal((await api.run(['drivers', 'get', itemId])).exitCode, 1);
});
