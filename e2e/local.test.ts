import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

interface Item {
  id: string;
  name: string;
}

interface Page<T = Item> {
  items: T[];
}

interface Result {
  exitCode: number;
  output: string;
  error: { code: string; message: string } | undefined;
}

const apiUrl = process.env.GRULA_API_URL ?? '';
const tokenFile = process.env.GRULA_E2E_TOKEN_FILE ?? '';
const main = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'grula-e2e-'));
const today = new Date().toISOString().slice(0, 10);
const nextYear = `${new Date().getUTCFullYear() + 1}-01-01`;
const marker = `cli-e2e-${Date.now()}`;
let environmentId = process.env.GRULA_ENVIRONMENT_ID ?? '';

function grula(...args: string[]): Promise<Result> {
  const env = {
    ...process.env,
    GRULA_API_URL: apiUrl,
    GRULA_TOKEN: readFileSync(tokenFile, 'utf8').trim(),
    GRULA_CONFIG_DIR: folder,
    GRULA_ENVIRONMENT_ID: environmentId,
  };

  return new Promise((resolve) => {
    execFile(process.execPath, [main, ...args], { env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({
        exitCode: typeof error?.code === 'number' ? error.code : 0,
        output: stdout,
        error: stderr ? (JSON.parse(stderr) as { error: { code: string; message: string } }).error : undefined,
      }),
    );
  });
}

async function succeed<T>(...args: string[]): Promise<T> {
  const result = await grula(...args);
  assert.equal(result.exitCode, 0, `${args.join(' ')}: ${JSON.stringify(result.error)}`);
  return (result.output ? JSON.parse(result.output) : undefined) as T;
}

function writeJson(name: string, value: unknown): string {
  const file = join(folder, name);
  writeFileSync(file, JSON.stringify(value));
  return file;
}

before(async () => {
  assert.match(apiUrl, /^http:\/\/localhost:\d+$/, 'These tests change data. GRULA_API_URL must be a local API, like http://localhost:60052');
  assert.ok(tokenFile, 'GRULA_E2E_TOKEN_FILE must name a file with a Personal Access Token of a Manager or Administrator');

  if (!environmentId) {
    const status = await succeed<{ organizations: { environments: Item[] }[] }>('auth', 'status');
    environmentId = status.organizations[0]?.environments[0]?.id ?? '';
  }
});

after(() => rmSync(folder, { recursive: true, force: true }));

test('reads', async () => {
  const [firstDriver] = (await succeed<Page>('drivers', 'list')).items;
  assert.ok(firstDriver);
  const commands = [
    ['pricing-version', 'get'],
    ['price-lists', 'list'],
    ['price-list-drivers', 'list'],
    ['price-adjustment-categories', 'list'],
    ['drivers', 'get', firstDriver.id],
    ['driver-items', 'list', firstDriver.id],
    ['guardrails', 'list'],
    ['guardrails', 'margin-floors'],
    ['customer-deals', 'availability'],
    ['price-files', 'availability'],
    ['price-tests', 'availability'],
    ['leakage-checks', 'availability'],
    ['sales-checks', 'availability'],
    ['rebates', 'availability'],
    ['impact-simulations', 'availability'],
    ['pricing-simulators', 'list'],
    ['alert-rules', 'list'],
    ['alerts', 'list'],
    ['organizations', 'list'],
    ['organizations', 'role'],
    ['environments', 'list'],
    ['lookup-analytics', 'summary'],
    ['lookup-analytics', 'events'],
    ['lookup-analytics', 'top-combinations', '--period', 'Last7Days'],
    ['lookup-analytics', 'daily', '--from', '2026-12-01', '--to', today],
    ['lookup-analytics', 'hourly', '--from', today, '--to', today],
    ['lookup-analytics', 'monthly-usage', '--months', '3'],
    ['lookup-analytics', 'guardrail-hits', '--from', '2026-12-01', '--to', today],
    ['lookup-analytics', 'failures', '--from', '2026-12-01', '--to', today],
    ['lookup-analytics', 'no-price', '--from', '2026-12-01', '--to', today],
    ['api', 'GET', '/api/v1/identity/me'],
  ];
  const failures = (await Promise.all(commands.map(async (args) => ({ args, result: await grula(...args) })))).filter(({ result }) => result.exitCode !== 0);
  assert.deepEqual(failures, []);
});

test('a Price List from creation to deletion', async () => {
  const [listDriver] = (await succeed<Page<Item & { driverId: string }>>('price-list-drivers', 'list')).items;
  assert.ok(listDriver, 'The local Environment needs a Price List driver');
  const driver = await succeed<Item>('drivers', 'get', listDriver.driverId);

  const itemId = await succeed<string>('driver-items', 'create', '--driver-id', driver.id, '--name', marker, '--value', marker, '--yes');
  const prices = (amount: number): unknown => ({
    pricingPolicyDriverItems: [{ pricingPolicyDriverId: listDriver.id, driverItemId: itemId }],
    pricingPolicyPrices: [{ amount: { amount, currencyThreeLetterCode: 'EUR' }, validFrom: '2026-01-01T00:00:00Z', validTo: null }],
  });

  const refused = await grula('price-lists', 'create', '--file', writeJson('list.json', prices(10.5)));
  assert.equal(refused.exitCode, 8);

  const listId = await succeed<string>('price-lists', 'create', '--file', writeJson('list.json', prices(10.5)), '--yes');
  const lookup = ['prices', 'get', '--driver', `${driver.name}=${marker}`, '--currency', 'EUR', '--date', today];
  assert.notEqual((await succeed<{ amount: unknown }>(...lookup)).amount, null);

  const { version } = await succeed<{ version: string }>('price-lists', 'get', listId);
  await succeed('price-lists', 'update', listId, '--file', writeJson('list.json', prices(11)), '--version', version, '--yes');
  const stale = await grula('price-lists', 'update', listId, '--file', writeJson('list.json', prices(12)), '--version', version, '--yes');
  assert.equal(stale.exitCode, 6, JSON.stringify(stale.error));

  await succeed('price-lists', 'delete', listId, '--yes');
  const item = await succeed<{ version: string }>('driver-items', 'get', itemId);
  await succeed('driver-items', 'delete', itemId, '--version', item.version, '--yes');
});

test('a draft Price Release', async (context) => {
  const availability = await grula('price-releases', 'availability');

  if (availability.exitCode !== 0 || !(JSON.parse(availability.output) as { enabled: boolean }).enabled) {
    context.skip('Price Releases are not available on this API');
    return;
  }

  const id = await succeed<string>('price-releases', 'create', '--name', marker, '--effective-date', nextYear);
  await succeed('price-releases', 'edit', id, '--name', `${marker} edited`, '--effective-date', nextYear);
  const release = await succeed<{ name: string; status: string; version: string }>('price-releases', 'get', id);
  assert.equal(release.name, `${marker} edited`);
  assert.equal(release.status, 'Draft');

  const approval = await grula('price-releases', 'approve', id, '--version', release.version);
  assert.notEqual(approval.exitCode, 0);

  await succeed('price-releases', 'list', '--status', 'Draft');
  await succeed('price-releases', 'delete', id);
  assert.equal((await grula('price-releases', 'get', id)).error?.code, 'not_found');
});

test('a Price Test, and a Price Release that differs from it', async (context) => {
  if (!(await succeed<{ enabled: boolean }>('price-tests', 'availability')).enabled) {
    context.skip('Price Tests are not available on this API');
    return;
  }

  const [listDriver] = (await succeed<Page<Item & { driverId: string }>>('price-list-drivers', 'list')).items;
  assert.ok(listDriver, 'The local Environment needs a Price List driver');
  const driver = await succeed<Item>('drivers', 'get', listDriver.driverId);
  const value = `${marker}-test`;
  const itemId = await succeed<string>('driver-items', 'create', '--driver-id', driver.id, '--name', value, '--value', value, '--yes');
  const list = {
    pricingPolicyDriverItems: [{ pricingPolicyDriverId: listDriver.id, driverItemId: itemId }],
    pricingPolicyPrices: [{ amount: { amount: 10.5, currencyThreeLetterCode: 'EUR' }, validFrom: '2026-01-01T00:00:00Z', validTo: null }],
  };
  const listId = await succeed<string>('price-lists', 'create', '--file', writeJson('tested-list.json', list), '--yes');
  const { amount } = await succeed<{ amount: { amount: number } }>('prices', 'get', '--driver', `${driver.name}=${value}`, '--currency', 'EUR', '--date', today);

  const expected = writeJson('expected.json', { expectedPrices: [{ validFrom: today, netPrice: amount.amount }] });
  const testId = await succeed<string>('price-tests', 'create', '--driver', `${driver.name}=${value}`, '--currency', 'EUR', '--reason', marker, '--file', expected);
  const { items } = await succeed<{ items: { id: string; status: string }[] }>('price-tests', 'list');
  assert.equal(items.find(({ id }) => id === testId)?.status, 'Passed');

  const { version } = await succeed<{ version: string }>('price-tests', 'get', testId);
  await succeed('price-tests', 'update', testId, '--reason', `${marker} edited`, '--version', version, '--file', expected);
  const csv = join(folder, 'price-tests.csv');
  await succeed('price-tests', 'export', '--save-to', csv);
  const preview = await succeed<{ newTestCount: number; changedTestCount: number; problemCount: number }>('price-tests', 'preview-import', '--csv-file', csv);
  assert.deepEqual([preview.newTestCount, preview.changedTestCount, preview.problemCount], [0, 0, 0]);
  await succeed('price-tests', 'import', '--csv-file', csv);

  const releaseId = await succeed<string>('price-releases', 'create', '--name', `${marker} tested`, '--effective-date', nextYear);
  await succeed('price-releases', 'mass-update', releaseId, '--price-list-id', listId, '--adjustment-type', 'Percentage', '--adjustment-value', '10');
  type Difference = { priceTestId: string; from: string; to: string | null; expectedNetPrice: number; proposedNetPrice: number; status: string };
  const getDifference = async (): Promise<Difference> => {
    const { differences } = await succeed<{ differences: Difference[] }>('price-releases', 'get-price-tests', releaseId);
    const found = differences.find(({ priceTestId }) => priceTestId === testId);
    assert.ok(found);
    return found;
  };
  const { status, priceTestId, from, to, expectedNetPrice, proposedNetPrice } = await getDifference();
  assert.equal(status, 'Open');

  const release = await succeed<{ version: string }>('price-releases', 'get', releaseId);
  const differences = writeJson('differences.json', { differences: [{ priceTestId, from, to, expectedNetPrice, proposedNetPrice }] });
  await succeed('price-releases', 'accept-differences', releaseId, '--version', release.version, '--reason', marker, '--file', differences);
  assert.equal((await getDifference()).status, 'Accepted');
  await succeed('price-releases', 'withdraw-acceptance', releaseId, '--price-test-id', testId, '--from', from);
  assert.equal((await getDifference()).status, 'Open');

  await succeed('price-releases', 'delete', releaseId);
  await succeed('price-tests', 'delete', testId);
  await succeed('price-lists', 'delete', listId, '--yes');
  const item = await succeed<{ version: string }>('driver-items', 'get', itemId);
  await succeed('driver-items', 'delete', itemId, '--version', item.version, '--yes');
});

test('a wrong price in an order, from sending it to the decision', async (context) => {
  if (!(await succeed<{ enabled: boolean }>('sales-checks', 'availability')).enabled) {
    context.skip('Sales checks are not available on this API');
    return;
  }

  const [listDriver] = (await succeed<Page<Item & { driverId: string }>>('price-list-drivers', 'list')).items;
  assert.ok(listDriver, 'The local Environment needs a Price List driver');
  const driver = await succeed<Item>('drivers', 'get', listDriver.driverId);
  const value = `${marker}-sold`;
  const itemId = await succeed<string>('driver-items', 'create', '--driver-id', driver.id, '--name', value, '--value', value, '--yes');
  const list = {
    pricingPolicyDriverItems: [{ pricingPolicyDriverId: listDriver.id, driverItemId: itemId }],
    pricingPolicyPrices: [{ amount: { amount: 10.5, currencyThreeLetterCode: 'EUR' }, validFrom: '2026-01-01T00:00:00Z', validTo: null }],
  };
  const listId = await succeed<string>('price-lists', 'create', '--file', writeJson('sold-list.json', list), '--yes');
  const { amount } = await succeed<{ amount: { amount: number } }>('prices', 'get', '--driver', `${driver.name}=${value}`, '--currency', 'EUR', '--date', today);
  const { items: drivers } = await succeed<Page>('drivers', 'list', '--all');
  const line = {
    document: marker,
    line: '1',
    customer: marker,
    product: value,
    documentDate: today,
    quantity: 10,
    currencyThreeLetterCode: 'EUR',
    netPrice: amount.amount - 1,
    drivers: drivers.map(({ name }) => ({ name, value: name === driver.name ? value : '' })),
  };
  const send = ['sales-lines', 'send', '--step', 'ErpOrder', '--complete-document', marker];
  const received = await succeed<{ changedCount: number }>(...send, '--file', writeJson('lines.json', { lines: [line] }));
  assert.equal(received.changedCount, 1);

  type Case = { case: { id: string; status: string; belowAmount: number }; version: string };
  let found: { id: string } | undefined;
  for (let attempt = 0; attempt < 60 && !found; attempt += 1) {
    await setTimeout(1000);
    [found] = (await succeed<Page>('discrepancy-cases', 'list', '--status', 'Undecided', '--search', marker)).items;
  }
  assert.ok(found, 'The wrong price must turn up as a case');
  const caseId = found.id;
  const getCase = (): Promise<Case> => succeed<Case>('discrepancy-cases', 'get', caseId);
  const act = async (...args: string[]): Promise<Case> => {
    const [name = '', ...options] = args;
    await succeed('discrepancy-cases', name, caseId, '--version', (await getCase()).version, ...options);
    return getCase();
  };

  const opened = await getCase();
  assert.deepEqual([opened.case.status, opened.case.belowAmount], ['Undecided', 10]);
  const { email } = (await succeed<{ email: string }[]>('discrepancy-cases', 'list-owners'))[0] ?? {};
  assert.ok(email);
  await act('change-owner', '--owner-email', email);
  await act('change-owner');
  const decided = await act('decide', '--decision', 'WrongPrice', '--cause', 'OutdatedPrice', '--note', marker);
  assert.equal(decided.case.status, 'WrongPrice');
  assert.equal((await grula('discrepancy-cases', 'reopen', caseId, '--version', opened.version, '--reason', marker)).exitCode, 6);
  assert.equal((await act('do-not-pursue', '--reason', marker)).case.status, 'NotPursued');
  assert.equal((await act('reopen', '--reason', marker)).case.status, 'Undecided');

  await succeed('sales-lines', 'list-unchecked', '--reason', 'UnknownDriverValue');
  const { minimumAmounts } = await succeed<{ minimumAmounts: unknown[] }>('sales-checks', 'get-settings');
  await succeed('sales-checks', 'change-settings', '--file', writeJson('settings.json', { minimumAmounts }));
  await succeed(...send, '--file', writeJson('no-lines.json', { lines: [] }));

  await succeed('price-lists', 'delete', listId, '--yes');
  const item = await succeed<{ version: string }>('driver-items', 'get', itemId);
  await succeed('driver-items', 'delete', itemId, '--version', item.version, '--yes');
});

test('a Rebate Agreement from its creation to the credit note', async (context) => {
  if (!(await succeed<{ enabled: boolean }>('rebates', 'availability')).enabled) {
    context.skip('Rebates are not available on this API');
    return;
  }

  const now = new Date();
  const periodFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const customer = `${marker}-rebate`;
  const line = { document: customer, line: '1', customer, product: marker, documentDate: periodFrom, quantity: 12, currencyThreeLetterCode: 'EUR', netPrice: 10_000, drivers: [] };
  await succeed('sales-lines', 'send', '--step', 'Invoice', '--file', writeJson('purchases.json', { lines: [line] }));

  const tiers = writeJson('tiers.json', { tiers: [{ from: 50_000, value: 2 }, { from: 100_000, value: 3 }] });
  const terms = ['--name', marker, '--customer-name', marker, '--customer-number', customer, '--currency', 'EUR', '--start-date', periodFrom, '--kind', 'Percentage', '--period-length', 'Month', '--file', tiers];
  type Settlement = { id: string; status: string; creditNote: string | null };
  type Agreement = { version: string; periods: { from: string; status: string; result: { turnover: number; amount: number } | null; settlement: Settlement | null }[] };
  const id = await succeed<string>('rebate-agreements', 'create', ...terms);
  const getAgreement = async () => {
    const { version, periods } = await succeed<Agreement>('rebate-agreements', 'get', id);
    const period = periods.find(({ from }) => from === periodFrom);
    assert.ok(period);
    return { version, period };
  };

  const calculated = await getAgreement();
  assert.deepEqual([calculated.period.status, calculated.period.result?.turnover, calculated.period.result?.amount], ['ReadyToSettle', 120_000, 3600]);
  await succeed('rebate-agreements', 'update', id, ...terms, '--calculation', 'StepByStep', '--no-leave-out-special-prices', '--version', calculated.version);
  const changed = await getAgreement();
  assert.equal(changed.period.result?.amount, 1600);
  assert.match((await grula('rebate-agreements', 'export-purchases', id, periodFrom)).output, new RegExp(customer));
  const { items } = await succeed<Page>('rebate-agreements', 'list', '--search', customer, '--ready-to-settle');
  assert.deepEqual(items.map((agreement) => agreement.id), [id]);
  await succeed('rebates', 'overview');

  const approve = ['rebate-settlements', 'approve', id, '--period-from', periodFrom];
  assert.notEqual((await grula(...approve, '--version', changed.version, '--calculated-amount', '3600')).exitCode, 0);
  const settlementId = await succeed<string>(...approve, '--version', changed.version, '--calculated-amount', '1600', '--amount', '1700', '--reason', marker);
  const approved = await getAgreement();
  await succeed('rebate-settlements', 'record-credit-note', id, settlementId, '--version', approved.version, '--credit-note', marker);
  const credited = await getAgreement();
  assert.deepEqual([credited.period.status, credited.period.settlement?.creditNote], ['Credited', marker]);
  assert.notEqual((await grula('rebate-agreements', 'delete', id, '--version', credited.version)).exitCode, 0);
  await succeed('rebate-settlements', 'withdraw', id, settlementId, '--version', credited.version, '--reason', marker);
  assert.equal((await getAgreement()).period.status, 'ReadyToSettle');

  const unusedId = await succeed<string>('rebate-agreements', 'create', ...terms);
  const { version } = await succeed<Agreement>('rebate-agreements', 'get', unusedId);
  await succeed('rebate-agreements', 'delete', unusedId, '--version', version);
});

test('failures', async () => {
  const missing = '99999999-9999-4999-8999-999999999999';
  assert.equal((await grula('price-lists', 'get', missing)).exitCode, 5);
  assert.equal((await grula('pricing-version', 'get', '--environment', missing)).exitCode, 4);
});
