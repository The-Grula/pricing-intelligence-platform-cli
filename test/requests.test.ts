import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { environmentId, FakeApi, type FakeResponse, itemId, organizationId, page, token } from './fake-api.ts';

let api: FakeApi;

beforeEach(async () => {
  api = await new FakeApi().start();
});

afterEach(() => api.stop());

function writeJson(name: string, value: unknown): string {
  const file = join(api.folder, name);
  writeFileSync(file, JSON.stringify(value));
  return file;
}

test('looks up a price and passes the answer through unchanged', async () => {
  const answer = '{"amount":{"amount":12.3400,"currencyThreeLetterCode":"EUR"},"pricingVersion":7}';
  api.on('POST /api/v1/price', { text: answer });

  const result = await api.run(['prices', 'get', '--driver', 'Product=A=B', '--driver', 'Client=ACME GmbH', '--currency', 'EUR', '--date', '2026-12-31', '--quantity', '2.5']);

  assert.equal(result.exitCode, 0);
  assert.equal(result.output, `${answer}\n`);
  assert.deepEqual(api.requests[0]?.body, {
    environmentId,
    priceDrivers: [
      { name: 'Product', value: 'A=B' },
      { name: 'Client', value: 'ACME GmbH' },
    ],
    currencyThreeLetterCode: 'EUR',
    pricingDate: '2026-12-31T00:00:00Z',
    quantity: 2.5,
  });
  assert.equal(api.requests[0]?.headers.authorization, `Bearer ${token}`);
});

test('no price found is a success', async () => {
  api.on('POST /api/v1/price', { body: { amount: null, priceComponents: [], pricingVersion: 7 } });
  const result = await api.run(['prices', 'get', '--driver', 'Product=X', '--currency', 'EUR']);
  assert.equal(result.exitCode, 0);
  assert.equal((result.json as { amount: null }).amount, null);
});

test('refuses input the API would mishandle, without sending it', async () => {
  const cases: [string[], string][] = [
    [['prices', 'get', '--currency', 'EUR'], '--driver'],
    [['prices', 'get', '--driver', 'Product=', '--currency', 'EUR'], 'priceDrivers[0].value'],
    [['prices', 'get', '--driver', 'Product=A', '--currency', 'EUR', '--date', '2026-02-30'], '--date (pricingDate)'],
    [['prices', 'get', '--driver', 'Product=A', '--currency', 'EUR', '--quantity', 'many'], '--quantity (quantity)'],
    [['drivers', 'get', 'not-an-id'], '<id>'],
    [['lookup-analytics', 'top-combinations', '--period', 'Yesterday'], '--period'],
    [['lookup-analytics', 'daily', '--from', '2026-12-01'], '--to'],
  ];

  for (const [args, field] of cases) {
    const result = await api.run(args);
    assert.equal(result.exitCode, 2, args.join(' '));
    assert.ok(field in (result.error?.fields as object), `${args.join(' ')}: ${JSON.stringify(result.error)}`);
  }

  assert.equal(api.requests.length, 0);
});

test('refuses unknown fields and unknown options', async () => {
  const file = writeJson('driver.json', { name: 'Region', nmae: 'typo' });
  const unknownField = await api.run(['drivers', 'create', '--file', file, '--yes']);
  assert.deepEqual(unknownField.error?.fields, { nmae: 'is not a known field' });

  const unknownOption = await api.run(['drivers', 'list', '--pages', '2']);
  assert.equal(unknownOption.exitCode, 2);
  assert.equal(api.requests.length, 0);
});

test('takes a body from a file or stdin, and options win', async () => {
  api.on('POST /api/v1/drivers', { status: 201, body: itemId });
  const file = writeJson('driver.json', { name: 'Region' });

  await api.run(['drivers', 'create', '--file', file, '--yes']);
  await api.run(['drivers', 'create', '--file', '-', '--name', 'Country', '--yes'], { stdin: '\uFEFF{"name":"Region"}' });

  assert.deepEqual(api.requests.map(({ body }) => body), [
    { name: 'Region', environmentId },
    { name: 'Country', environmentId },
  ]);
});

test('never waits for a person to type', async () => {
  const result = await api.run(['drivers', 'create', '--file', '-', '--yes']);
  assert.equal(result.exitCode, 2);
  assert.match(String(result.error?.message), /nothing is piped in/);
});

test('sends every kind of nested body the schema describes', async () => {
  api.on('POST /api/v1/pricing-policies', { status: 201, body: itemId });
  const body = {
    pricingPolicyDriverItems: [{ pricingPolicyDriverId: itemId, driverItemId: itemId }],
    pricingPolicyPrices: [{ amount: { amount: 10.5, currencyThreeLetterCode: 'EUR' }, validFrom: '2027-01-01', validTo: null }],
  };
  const result = await api.run(['price-lists', 'create', '--file', writeJson('list.json', body), '--yes']);
  assert.equal(result.exitCode, 0, JSON.stringify(result.error));
  assert.deepEqual(api.requests[0]?.body, { ...body, environmentId });

  const broken = await api.run(['price-lists', 'create', '--file', writeJson('broken.json', { ...body, pricingPolicyDriverItems: [{ driverItemId: 'x' }] }), '--yes']);
  assert.deepEqual(Object.keys(broken.error?.fields as object), [
    'pricingPolicyDriverItems[0].pricingPolicyDriverId',
    'pricingPolicyDriverItems[0].driverItemId',
  ]);
});

test('fills the category from the path into the body', async () => {
  api.on(`POST /api/v1/price-adjustment-policy-categories/${itemId}/drivers`, { status: 201, body: itemId });
  const result = await api.run(['price-adjustment-category-drivers', 'create', itemId, '--driver-id', itemId, '--name', 'Client', '--order', '1', '--yes']);
  assert.equal(result.exitCode, 0, JSON.stringify(result.error));
  assert.deepEqual(api.requests[0]?.body, { driverId: itemId, name: 'Client', order: 1, priceAdjustmentPolicyCategoryId: itemId });
});

test('repeats list options and pages', async () => {
  api.on('GET /api/v1/price-releases', page([]));
  await api.run(['price-releases', 'list', '--status', 'InReview', '--status', 'Approved', '--page', '3', '--page-size', '10']);
  const query = api.requests[0]?.query;
  assert.deepEqual(query?.getAll('status'), ['InReview', 'Approved']);
  assert.equal(query?.get('pageIndex'), '3');
  assert.equal(query?.get('itemsPerPage'), '10');
  assert.equal(query?.get('environmentId'), environmentId);
});

test('--all fetches every page', async () => {
  api.on('GET /api/v1/drivers', page([{ id: 1 }, { id: 2 }], true), page([{ id: 3 }]));
  const result = await api.run(['drivers', 'list', '--all']);
  assert.deepEqual((result.json as { items: unknown[] }).items, [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(api.requests.map(({ query }) => query.get('pageIndex')), ['1', '2']);
});

const lookupLists = {
  events: '/api/v1/analytics/price-lookups/events',
  'top-combinations': '/api/v1/analytics/price-lookups/top-driver-combinations',
  'no-price': '/api/v1/analytics/price-lookups/null-price-drivers',
};
const lookupListOptions: Record<string, string[]> = {
  'top-combinations': ['--period', 'Last7Days'],
  'no-price': ['--from', '2026-12-01', '--to', '2026-12-31'],
};

function lookupPage({ query }: { query: URLSearchParams }): FakeResponse {
  const all = [1, 2, 3].map((id) => ({ id }));
  const pageIndex = Number(query.get('pageIndex'));
  const itemsPerPage = query.get('itemsPerPage') === '100' ? 2 : Number(query.get('itemsPerPage'));
  const noOfPages = Math.ceil(all.length / itemsPerPage);
  const items = all.slice(pageIndex * itemsPerPage, (pageIndex + 1) * itemsPerPage);
  return { body: { items, total: 3, pageIndex, itemsPerPage, noOfPages, hasNextPage: pageIndex < noOfPages, hasPreviousPage: pageIndex > 1 } };
}

test('lookup analytics lists start at page 1, although the API counts from 0', async () => {
  for (const [name, path] of Object.entries(lookupLists)) {
    api.on(`GET ${path}`, lookupPage);
    const list = ['lookup-analytics', name, ...(lookupListOptions[name] ?? [])];

    const first = (await api.run([...list, '--page-size', '2'])).json as Record<string, unknown>;
    assert.deepEqual(first, { items: [{ id: 1 }, { id: 2 }], total: 3, pageIndex: 1, itemsPerPage: 2, noOfPages: 2, hasNextPage: true, hasPreviousPage: false });

    const second = (await api.run([...list, '--page-size', '2', '--page', '2'])).json as Record<string, unknown>;
    assert.deepEqual(second, { items: [{ id: 3 }], total: 3, pageIndex: 2, itemsPerPage: 2, noOfPages: 2, hasNextPage: false, hasPreviousPage: true });

    api.requests.length = 0;
    const all = (await api.run([...list, '--all'])).json as { items: unknown };
    assert.deepEqual(all.items, [{ id: 1 }, { id: 2 }, { id: 3 }]);
    assert.deepEqual(api.requests.map(({ query }) => query.get('pageIndex')), ['0', '1']);
  }
});

test('--to includes the whole last day', async () => {
  api.on(`GET ${lookupLists['no-price']}`, lookupPage);
  await api.run(['lookup-analytics', 'no-price', '--from', '2026-12-31', '--to', '2026-12-31']);
  assert.equal(api.requests[0]?.query.get('fromDate'), '2026-12-31T00:00:00Z');
  assert.equal(api.requests[0]?.query.get('toDate'), '2026-12-31T23:59:59.999Z');

  await api.run(['lookup-analytics', 'no-price', '--from', '2026-12-31', '--to', '2026-12-31T12:00:00Z']);
  assert.equal(api.requests[1]?.query.get('toDate'), '2026-12-31T12:00:00Z');
});

test('an end date without a time includes the whole day, as an option and in a file', async () => {
  const end = '2027-06-30T23:59:59.999Z';
  api
    .on('POST /api/v1/pricing-policies/mass-update', { body: {} })
    .on('POST /api/v1/pricing-policies/mass-update/preview', { body: [] })
    .on(`POST /api/v1/price-releases/${itemId}/mass-update`, { body: {} })
    .on(`PUT /api/v1/price-releases/${itemId}/price-lists`, { body: itemId });
  const terms = ['--adjustment-type', 'Percentage', '--adjustment-value', '3', '--price-list-id', itemId];
  const live = [...terms, '--new-valid-from', '2027-06-30', '--new-valid-to', '2027-06-30'];
  const price = { currencyThreeLetterCode: 'EUR', amount: 10 };
  const file = writeJson('list.json', { driverItems: [], prices: [{ ...price, validTo: '2027-06-30' }, { ...price, validTo: '2027-06-30T12:00:00Z' }, { ...price, validTo: null }] });
  const runs = [
    ['price-lists', 'mass-update', ...live, '--file', writeJson('versions.json', { versions: { [itemId]: 'v1' } }), '--yes'],
    ['price-lists', 'preview-mass-update', ...live],
    ['price-releases', 'mass-update', itemId, ...terms, '--valid-to', '2027-06-30'],
    ['price-releases', 'mass-update', itemId, ...terms, '--file', writeJson('terms.json', { validTo: '2027-06-30' })],
    ['price-releases', 'save-price-list', itemId, '--file', file],
  ];

  for (const args of runs) {
    const result = await api.run(args);
    assert.equal(result.exitCode, 0, JSON.stringify(result.error));
  }

  const [update, preview, option, fromFile, saved] = api.requests.map(({ body }) => body as Record<string, unknown>);
  assert.equal(update?.newValidFrom, '2027-06-30T00:00:00Z');
  assert.deepEqual([update?.newValidTo, preview?.newValidTo, option?.validTo, fromFile?.validTo], [end, end, end, end]);
  assert.deepEqual((saved?.prices as { validTo: unknown }[]).map(({ validTo }) => validTo), [end, '2027-06-30T12:00:00Z', null]);
});

test('exports a Price File to stdout or a file, byte for byte', async () => {
  api.on('GET /api/v1/price-files/export', { text: '\uFEFFProduct;Price\nA;1', headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
  const printed = await api.run(['price-files', 'export', '--valid-on', '2026-12-31']);
  assert.equal(printed.output, '\uFEFFProduct;Price\nA;1');

  const file = join(api.folder, 'prices.csv');
  const saved = await api.run(['price-files', 'export', '--valid-on', '2026-12-31', '--save-to', file]);
  assert.deepEqual(saved.json, { savedTo: file, bytes: 20 });

  api.on('POST /api/v1/price-files/import/preview', { body: { pricingVersion: 7 } });
  await api.run(['price-files', 'preview', '--csv-file', file, '--effective-from', '2027-01-01']);
  assert.deepEqual(api.requests.at(-1)?.body, { csv: 'Product;Price\nA;1', effectiveFrom: '2027-01-01T00:00:00Z', environmentId });
});

test('creates a Price Test from options and a file of Expected Prices', async () => {
  api.on('POST /api/v1/price-tests', { status: 201, body: itemId });
  const expectedPrices = [{ validFrom: '2027-01-01', netPrice: 95.5 }];
  const file = writeJson('expected.json', { expectedPrices });
  const result = await api.run(['price-tests', 'create', '--driver', 'Product=ABC', '--currency', 'EUR', '--reason', 'Contract', '--file', file]);
  assert.equal(result.exitCode, 0, JSON.stringify(result.error));
  assert.deepEqual(api.requests[0]?.body, {
    expectedPrices,
    currencyThreeLetterCode: 'EUR',
    reason: 'Contract',
    priceDrivers: [{ name: 'Product', value: 'ABC' }],
    environmentId,
  });
});

test('exports Price Tests to a file that can be imported again', async () => {
  const csv = '\uFEFFProduct,currency,expectedNetPrice\nABC,EUR,95.50';
  api
    .on('GET /api/v1/price-tests/export', { text: csv, headers: { 'Content-Type': 'text/csv; charset=utf-8' } })
    .on('POST /api/v1/price-tests/import', { body: { newTestCount: 0, changedTestCount: 0 } });
  const file = join(api.folder, 'tests.csv');
  assert.equal((await api.run(['price-tests', 'export', '--save-to', file])).exitCode, 0);
  assert.equal((await api.run(['price-tests', 'import', '--csv-file', file])).exitCode, 0);
  assert.deepEqual(api.requests[1]?.body, { csv: csv.slice(1), environmentId });
});

test('says when Price Tests are switched off', async () => {
  api.on('GET /api/v1/price-tests', { status: 404 }).on('GET /api/v1/price-tests/availability', { body: { enabled: false } });
  const result = await api.run(['price-tests', 'list']);
  assert.equal(result.exitCode, 5);
  assert.equal(result.error?.code, 'feature_off');
});

test('refuses a CSV that is not UTF-8', async () => {
  const file = join(api.folder, 'latin.csv');
  writeFileSync(file, Buffer.from([0x4b, 0xfc, 0x63, 0x68, 0x65]));
  const result = await api.run(['leakage-checks', 'run', '--csv-file', file]);
  assert.equal(result.exitCode, 2);
  assert.match(String(result.error?.message), /not UTF-8/);
});

test('prints a table on request', async () => {
  api.on('GET /api/v1/drivers', page([{ id: 1, name: 'Product' }, { id: 22, name: 'Client' }]));
  const result = await api.run(['drivers', 'list', '--output', 'table']);
  assert.equal(result.output, 'id  name\n1   Product\n22  Client\n');
});

test('uses the only Environment for reads, and never guesses for changes', async () => {
  api.withEnvironments({ id: environmentId, name: 'Production' }).on('GET /api/v1/drivers', page([]));
  const env = { GRULA_ENVIRONMENT_ID: undefined };

  assert.equal((await api.run(['drivers', 'list'], { env })).exitCode, 0);

  const change = await api.run(['drivers', 'create', '--name', 'Region', '--yes'], { env });
  assert.equal(change.exitCode, 2);
  assert.equal(change.error?.code, 'environment_required');
  assert.deepEqual(change.error?.choices, [{ id: environmentId, name: 'Production', organization: 'ACME' }]);
  assert.ok(api.requests.every(({ method }) => method === 'GET'));
});

test('lists the choices when a read could mean several Environments', async () => {
  api.withEnvironments({ id: environmentId, name: 'Production' }, { id: itemId, name: 'Staging' });
  const result = await api.run(['drivers', 'list'], { env: { GRULA_ENVIRONMENT_ID: undefined } });
  assert.equal(result.exitCode, 2);
  assert.equal((result.error?.choices as unknown[]).length, 2);
});

test('the Environment option wins over the variable, which wins over the saved default', async () => {
  api.on('GET /api/v1/pricing-version', { body: { version: 1 } });
  await api.run(['config', 'set', 'environment', itemId]);
  await api.run(['pricing-version', 'get'], { env: { GRULA_ENVIRONMENT_ID: undefined } });
  await api.run(['pricing-version', 'get']);
  await api.run(['pricing-version', 'get', '--environment', organizationId]);
  assert.deepEqual(api.requests.map(({ query }) => query.get('environmentId')), [itemId, environmentId, organizationId]);
});

test('refuses two different Environments in one request', async () => {
  const file = writeJson('driver.json', { name: 'Region', environmentId: itemId });
  const result = await api.run(['drivers', 'create', '--file', file, '--environment', environmentId, '--yes']);
  assert.equal(result.exitCode, 2);
  assert.equal(api.requests.length, 0);
});

test('sends the chosen Organization', async () => {
  api.on(`GET /api/v1/drivers/${itemId}`, { body: {} });
  await api.run(['drivers', 'get', itemId, '--organization', organizationId]);
  assert.equal(api.requests[0]?.headers['x-organization-id'], organizationId);
});

test('sales lines come from a file, and complete documents from options', async () => {
  api.on('POST /api/v1/sales-checks/sales-lines', { body: { receivedCount: 1, changedCount: 1, tooOldCount: 0 } });
  const file = join(api.folder, 'lines.json');
  const line = { document: 'O1', line: '1', customer: 'C1', product: 'P1', documentDate: '2027-01-15', quantity: 1, currencyThreeLetterCode: 'EUR', netPrice: 9.5, drivers: [{ name: 'Region', value: '' }] };
  writeFileSync(file, JSON.stringify({ lines: [line] }));
  const result = await api.run(['sales-lines', 'send', '--step', 'ErpOrder', '--complete-document', 'O1', '--complete-document', 'O2', '--file', file]);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(api.requests[0]?.body, { lines: [line], step: 'ErpOrder', completeDocuments: ['O1', 'O2'], environmentId });

  writeFileSync(file, JSON.stringify({ lines: [{ ...line, netPrice: undefined }] }));
  const invalid = await api.run(['sales-lines', 'send', '--step', 'Quote', '--file', file]);
  assert.deepEqual(invalid.error?.fields, { '--step (step)': 'must be one of ShopOrder, ErpOrder, Invoice', 'lines[0].netPrice': 'is required' });
});

test('a Rebate Agreement comes from options and a file of Rebate Tiers', async () => {
  api.on('POST /api/v1/rebates/agreements', { status: 201, body: itemId });
  const tiers = [{ from: 50_000, value: 2 }, { from: 100_000, value: 3 }];
  const options = ['--name', 'Annual rebate', '--customer-name', 'ACME', '--customer-number', 'C1', '--customer-number', 'C2', '--currency', 'EUR'];
  const create = ['rebate-agreements', 'create', ...options, '--start-date', '2027-01-01', '--end-date', '2027-12-31', '--period-length', 'Year', '--file', writeJson('tiers.json', { tiers })];
  assert.equal((await api.run([...create, '--kind', 'Percentage'])).exitCode, 0);
  assert.deepEqual(api.requests[0]?.body, {
    tiers,
    name: 'Annual rebate',
    customerName: 'ACME',
    customerNumbers: ['C1', 'C2'],
    currencyThreeLetterCode: 'EUR',
    startDate: '2027-01-01',
    endDate: '2027-12-31',
    kind: 'Percentage',
    periodLength: 'Year',
    environmentId,
  });
  assert.deepEqual(Object.keys((await api.run([...create, '--kind', 'Discount'])).error?.fields as object), ['--kind (kind)']);
});

test('a Rebate Settlement needs the version and the amount that were reviewed', async () => {
  const path = `/api/v1/rebates/agreements/${itemId}/settlements`;
  api.on(`POST ${path}`, { body: itemId });
  const approve = ['rebate-settlements', 'approve', itemId, '--period-from', '2027-01-01'];
  assert.deepEqual(Object.keys((await api.run(approve)).error?.fields as object), ['--version (version)', '--calculated-amount (calculatedAmount)']);
  assert.equal((await api.run([...approve, '--version', 'AAA=', '--calculated-amount', '3600'])).exitCode, 0);
  assert.deepEqual(api.requests.map(({ body }) => body), [{ version: 'AAA=', periodFrom: '2027-01-01', calculatedAmount: 3600, environmentId }]);
});

test('exports the purchases of a Rebate Period', async () => {
  api.on(`GET /api/v1/rebates/agreements/${itemId}/periods/2027-01-01/purchases`, { text: 'Document,Amount\nINV-1,100', headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
  assert.equal((await api.run(['rebate-agreements', 'export-purchases', itemId, '2027-01-01'])).output, 'Document,Amount\nINV-1,100');
  assert.equal((await api.run(['rebate-agreements', 'export-purchases', itemId, 'January'])).exitCode, 2);
});

test('changing a Discrepancy Case needs the version that was reviewed', async () => {
  const path = `/api/v1/sales-checks/cases/${itemId}/owner`;
  api.on(`POST ${path}`, { status: 204 });
  assert.ok('--version (version)' in ((await api.run(['discrepancy-cases', 'change-owner', itemId])).error?.fields as object));
  assert.equal((await api.run(['discrepancy-cases', 'change-owner', itemId, '--version', 'AAA='])).exitCode, 0);
  assert.deepEqual(api.requests.map(({ body }) => body), [{ version: 'AAA=', environmentId }]);
});
