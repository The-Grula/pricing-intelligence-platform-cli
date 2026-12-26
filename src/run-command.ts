import { randomUUID } from 'node:crypto';
import { closeSync, openSync, rmSync, writeFileSync } from 'node:fs';
import type { ApiRequest, ApiResponse } from './client.ts';
import { type CommandOption, type CommandShape, getBodySchema, getShape } from './command-shape.ts';
import { availabilityOperations, type CommandDefinition } from './commands.ts';
import { CliError, ExitCode, invalidInput } from './errors.ts';
import type { components } from './generated/api.ts';
import { getText, InputReader, type OptionTypes, type OptionValues, parseOptions } from './input.ts';
import { getOutputFormat, writeValue } from './output.ts';
import type { Runtime } from './runtime.ts';
import { Session } from './session.ts';
import { getOperation, getValueType, type JsonSchema } from './spec.ts';
import { findProblems, includeWholeEndDays, isDate, isEndDate, toEndOfDay } from './validation.ts';

const defaultPageSize = 50;
const maxPageSize = 100;

type Body = Record<string, unknown>;

interface Page {
  items: unknown[];
  noOfPages: number;
  hasNextPage: boolean;
  [field: string]: unknown;
}

export function getOptionTypes(definition: CommandDefinition, shape: CommandShape): OptionTypes {
  const types: OptionTypes = {};

  for (const { flag, schema } of shape.options) {
    const type = getValueType(schema);
    types[flag] = { type: type === 'boolean' ? 'boolean' : 'string', multiple: type === 'array' };
  }

  return {
    ...types,
    ...(shape.takesDrivers && { driver: { type: 'string', multiple: true } }),
    ...(shape.acceptsFile && { file: { type: 'string' } }),
    ...(shape.acceptsCsv && { 'csv-file': { type: 'string' } }),
    ...(shape.isPaged && { page: { type: 'string' }, 'page-size': { type: 'string' }, all: { type: 'boolean' } }),
    ...(shape.isCsvExport && { 'save-to': { type: 'string' } }),
    ...(definition.returnsSecret && { 'secret-file': { type: 'string' } }),
    ...(shape.operation.acceptsIdempotencyKey && { 'idempotency-key': { type: 'string' } }),
  };
}

function convertText(text: string, schema: JsonSchema, property = ''): unknown {
  const type = getValueType(schema);

  if (type === 'number' || type === 'integer') {
    return text.trim() === '' ? Number.NaN : Number(text);
  }

  if (schema.format !== 'date-time' || !isDate(text)) return text;
  return isEndDate(property) ? toEndOfDay(text) : `${text}T00:00:00Z`;
}

function readOption(option: CommandOption, values: OptionValues): unknown {
  const value = values[option.flag];

  if (Array.isArray(value)) {
    return value.map((item) => convertText(String(item), option.schema.items ?? {}));
  }

  return typeof value === 'string' ? convertText(value, option.schema, option.property) : value;
}

function requireValid(problems: Record<string, string>, commandName: string, message: string): void {
  if (Object.keys(problems).length > 0) {
    throw invalidInput(message, { fields: problems, hint: `Run "grula ${commandName} --help" or "grula schema ${commandName}".` });
  }
}

function readDrivers(values: OptionValues): { name: string; value: string }[] {
  return ([values.driver ?? []].flat() as string[]).map((text) => {
    const separator = text.indexOf('=');

    if (separator < 1) {
      throw invalidInput(`--driver ${text} must look like Name=Value.`);
    }

    return { name: text.slice(0, separator), value: text.slice(separator + 1) };
  });
}

function readPageNumber(values: OptionValues, name: string, fallback: number, max: number): number {
  const text = getText(values, name);
  const value = text === undefined ? fallback : Number(text);

  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw invalidInput(max === maxPageSize ? `--${name} must be between 1 and ${max}.` : `--${name} must be 1 or more.`);
  }

  return value;
}

function readPathValues(definition: CommandDefinition, shape: CommandShape, positionals: string[]): Map<string, string> {
  if (positionals.length !== shape.positionals.length) {
    const expected = shape.positionals.map(({ label }) => `<${label}>`).join(' ') || 'no arguments';
    throw invalidInput(`"grula ${definition.name}" takes ${expected}.`, { hint: `Run "grula ${definition.name} --help".` });
  }

  const pathValues = new Map(shape.positionals.map(({ parameter }, index) => [parameter.name, positionals[index]!]));
  const problems = Object.assign(
    {},
    ...shape.positionals.map(({ label, parameter }) => findProblems(pathValues.get(parameter.name), parameter.schema, `<${label}>`)),
  ) as Record<string, string>;
  requireValid(problems, definition.name, 'The arguments are not valid.');

  return pathValues;
}

function buildPath(shape: CommandShape, pathValues: Map<string, string>): string {
  return shape.operation.path.replace(/\{(\w+)\}/g, (_match, name: string) => encodeURIComponent(pathValues.get(name)!));
}

function buildQuery(definition: CommandDefinition, shape: CommandShape, values: OptionValues): [string, string][] {
  const query: [string, string][] = [];
  const problems: Record<string, string> = {};

  for (const option of shape.options.filter(({ location }) => location === 'query')) {
    const value = readOption(option, values);

    if (value === undefined) {
      if (option.isRequired) problems[`--${option.flag}`] = 'is required';
      continue;
    }

    Object.assign(problems, findProblems(value, option.schema, `--${option.flag}`));
    query.push(...[value].flat().map((item): [string, string] => [option.property, String(item)]));
  }

  requireValid(problems, definition.name, 'The options are not valid.');
  return query;
}

async function buildBody(
  shape: CommandShape,
  values: OptionValues,
  reader: InputReader,
): Promise<Body | undefined> {
  if (!shape.operation.body) {
    return undefined;
  }

  const file = getText(values, 'file');
  const csvFile = getText(values, 'csv-file');
  const body = file ? (includeWholeEndDays(await reader.readJsonObject(file, '--file')) as Body) : {};

  if (csvFile) {
    body.csv = await reader.readText(csvFile, '--csv-file');
  }

  for (const option of shape.options.filter(({ location }) => location === 'body')) {
    const value = readOption(option, values);
    if (value !== undefined) body[option.property] = value;
  }

  const drivers = shape.takesDrivers ? readDrivers(values) : [];

  if (drivers.length > 0) {
    body.priceDrivers = drivers;
  }

  return body;
}

function nameProblemsByOption(problems: Record<string, string>, shape: CommandShape): Record<string, string> {
  const flags = new Map(shape.options.filter(({ location }) => location === 'body').map(({ property, flag }) => [property, flag]));

  return Object.fromEntries(
    Object.entries(problems).map(([name, problem]) => {
      if (name === 'csv') return ['--csv-file', problem];
      if (name === 'priceDrivers') return ['--driver', problem];
      const flag = flags.get(name);
      return [flag ? `--${flag} (${name})` : name, problem];
    }),
  );
}

async function fetchReleaseVersion(session: Session, releaseId: string, environmentId: string): Promise<string> {
  const release = await session.client.getJson<components['schemas']['PriceReleaseReadModel']>(`/api/v1/price-releases/${releaseId}`, [
    ['environmentId', environmentId],
  ]);
  return release.version;
}

function summarizeCsv(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'csv' in body && typeof body.csv === 'string'
    ? { ...body, csv: `(${body.csv.length} characters)` }
    : body;
}

export function requireConfirmation(session: Session, request: ApiRequest, isConfirmed: boolean): void {
  if (isConfirmed) {
    return;
  }

  const url = new URL(request.path, session.apiUrl);

  for (const [name, value] of request.query ?? []) {
    url.searchParams.append(name, value);
  }

  const body = summarizeCsv(request.body);

  throw new CliError(ExitCode.ConfirmationRequired, 'confirmation_required', 'This changes live prices. Nothing was sent.', {
    hint: 'Check the request, then run the same command with --yes.',
    request: { method: request.method, url: url.href, ...(body !== undefined && { body }) },
  });
}

async function explainNotFound(error: unknown, definition: CommandDefinition, session: Session, environmentId: string | undefined): Promise<unknown> {
  if (!(error instanceof CliError) || error.code !== 'not_found' || !definition.feature || !environmentId) {
    return error;
  }

  const { path } = getOperation(availabilityOperations[definition.feature]);
  const availability = await session.client.getJson<{ enabled: boolean }>(path, [['environmentId', environmentId]]).catch(() => undefined);

  return availability?.enabled === false
    ? new CliError(ExitCode.NotFound, 'feature_off', 'This feature is switched off for the Organization.', { status: 404 })
    : error;
}

function readPage({ bytes }: ApiResponse): Page {
  return JSON.parse(bytes.toString('utf8')) as Page;
}

async function sendPage(session: Session, request: ApiRequest, definition: CommandDefinition, page: number, pageSize: number): Promise<ApiResponse> {
  const pageIndex = definition.countsPagesFromZero ? page - 1 : page;
  const response = await session.client.send({
    ...request,
    query: [...(request.query ?? []), ['pageIndex', String(pageIndex)], ['itemsPerPage', String(pageSize)]],
  });

  if (!definition.countsPagesFromZero) {
    return response;
  }

  const result = readPage(response);
  const countedFromOne = { ...result, pageIndex: page, hasNextPage: page < result.noOfPages, hasPreviousPage: page > 1 };
  return { ...response, bytes: Buffer.from(JSON.stringify(countedFromOne)) };
}

async function sendAllPages(session: Session, request: ApiRequest, definition: CommandDefinition): Promise<Page> {
  const items: unknown[] = [];

  for (let page = 1; ; page++) {
    const result = readPage(await sendPage(session, request, definition, page, maxPageSize));
    items.push(...result.items);

    if (!result.hasNextPage) {
      return { ...result, items, pageIndex: 1, itemsPerPage: items.length, hasPreviousPage: false };
    }
  }
}

function writeResponse(runtime: Runtime, response: ApiResponse, values: OptionValues): void {
  if (response.bytes.length === 0) {
    return;
  }

  if (!response.isJson) {
    runtime.writeOutput(response.bytes);
    return;
  }

  const text = response.bytes.toString('utf8');

  if (getOutputFormat(values) === 'table') {
    writeValue(runtime, JSON.parse(text), 'table');
  } else {
    runtime.writeOutput(`${text}\n`);
  }
}

async function sendForSecret(session: Session, request: ApiRequest, secretFile: string, values: OptionValues): Promise<void> {
  let descriptor: number;

  try {
    descriptor = openSync(secretFile, 'wx', 0o600);
  } catch (error) {
    const isTaken = (error as NodeJS.ErrnoException).code === 'EEXIST';
    throw invalidInput(isTaken ? `--secret-file: ${secretFile} already exists.` : `--secret-file: ${secretFile} can't be created.`);
  }

  let response: ApiResponse;

  try {
    response = await session.client.send(request);
  } catch (error) {
    closeSync(descriptor);
    rmSync(secretFile);
    throw error;
  }

  const { secret, ...rest } = JSON.parse(response.bytes.toString('utf8')) as { secret: string };
  writeFileSync(descriptor, secret);
  closeSync(descriptor);
  writeValue(session.runtime, { ...rest, secretFile }, getOutputFormat(values));
}

export async function runCommand(definition: CommandDefinition, args: string[], runtime: Runtime): Promise<void> {
  const shape = getShape(definition);
  const { values, positionals } = parseOptions(args, getOptionTypes(definition, shape), definition.name);
  getOutputFormat(values);

  const environmentOption = getText(values, 'environment');
  const organizationOption = getText(values, 'organization');
  const session = new Session(runtime, {
    ...(environmentOption !== undefined && { environment: environmentOption }),
    ...(organizationOption !== undefined && { organization: organizationOption }),
  });
  session.requireAllowed(definition.effect);

  const secretFile = getText(values, 'secret-file');

  if (definition.returnsSecret && !secretFile) {
    throw invalidInput('--secret-file is required, because the signing secret is shown only once.', {
      hint: 'Name a file that does not exist yet.',
    });
  }

  const idempotencyKey = getText(values, 'idempotency-key');

  if (idempotencyKey !== undefined) {
    requireValid(findProblems(idempotencyKey, { type: 'string', format: 'uuid' }, '--idempotency-key'), definition.name, 'The options are not valid.');
  }

  const page = readPageNumber(values, 'page', 1, Number.MAX_SAFE_INTEGER);
  const pageSize = readPageNumber(values, 'page-size', defaultPageSize, maxPageSize);

  if (values.all && (values.page !== undefined || values['page-size'] !== undefined)) {
    throw invalidInput("--all can't be combined with --page or --page-size.");
  }

  const pathValues = readPathValues(definition, shape, positionals);
  const query = buildQuery(definition, shape, values);
  const body = await buildBody(shape, values, new InputReader(runtime));

  if (body) {
    const problems = findProblems(body, getBodySchema(shape)!);
    if (definition.fetchesReleaseVersion && body.version === undefined) delete problems.version;
    requireValid(nameProblemsByOption(problems, shape), definition.name, 'The input is not valid.');
  }

  if (shape.organizationInPath) {
    pathValues.set('organizationId', await session.resolveOrganizationId());
  }

  const environmentId = shape.environmentIn && (await session.resolveEnvironmentId(definition.effect, body?.environmentId));

  if (environmentId && shape.environmentIn === 'query') query.push(['environmentId', environmentId]);
  if (environmentId && body) body.environmentId = environmentId;
  if (body && shape.categoryFieldFromPath) body[shape.categoryFieldFromPath] = pathValues.get('categoryId');

  const isExplicitVersion = body?.version !== undefined || query.some(([name]) => name === 'version');

  try {
    if (definition.fetchesReleaseVersion && environmentId && !isExplicitVersion) {
      const version = await fetchReleaseVersion(session, positionals[0]!, environmentId);
      if (body) body.version = version;
      else query.push(['version', version]);
    }

    const request: ApiRequest = {
      method: shape.operation.method,
      path: buildPath(shape, pathValues),
      query,
      isRead: definition.effect === 'read',
      ...(body && { body }),
      ...(session.organizationId && { organizationId: session.organizationId }),
      ...(shape.operation.acceptsIdempotencyKey && { idempotencyKey: idempotencyKey ?? randomUUID() }),
    };

    if (definition.effect === 'live-change') {
      requireConfirmation(session, request, values.yes === true);
    }

    if (secretFile) {
      await sendForSecret(session, request, secretFile, values);
      return;
    }

    if (values.all) {
      writeValue(runtime, await sendAllPages(session, request, definition), getOutputFormat(values));
      return;
    }

    const response = shape.isPaged ? await sendPage(session, request, definition, page, pageSize) : await session.client.send(request);
    const saveTo = getText(values, 'save-to');

    if (saveTo) {
      writeFileSync(saveTo, response.bytes);
      writeValue(runtime, { savedTo: saveTo, bytes: response.bytes.length }, getOutputFormat(values));
      return;
    }

    writeResponse(runtime, response, values);
  } catch (error) {
    throw await explainNotFound(error, definition, session, environmentId);
  }
}
