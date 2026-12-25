import { readFileSync } from 'node:fs';
import type { operations } from './generated/api.ts';

export type OperationId = keyof operations;

export interface JsonSchema {
  type?: string | string[];
  format?: string;
  enum?: (string | null)[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  minLength?: number;
}

interface RawSchema extends Omit<JsonSchema, 'properties' | 'items'> {
  $ref?: string;
  oneOf?: RawSchema[];
  properties?: Record<string, RawSchema>;
  items?: RawSchema;
}

export interface Parameter {
  name: string;
  in: 'path' | 'query' | 'header';
  required: boolean;
  schema: JsonSchema;
}

export interface Operation {
  id: OperationId;
  method: string;
  path: string;
  parameters: Parameter[];
  acceptsIdempotencyKey: boolean;
  body?: JsonSchema;
  response?: JsonSchema;
}

interface RawContent {
  content?: Record<string, { schema?: RawSchema }>;
}

interface RawOperation {
  operationId: OperationId;
  parameters?: { name: string; in: Parameter['in']; required?: boolean; schema: RawSchema }[];
  requestBody?: RawContent;
  responses: Record<string, RawContent>;
}

interface RawDocument {
  paths: Record<string, Record<string, RawOperation>>;
  components: { schemas: Record<string, RawSchema> };
}

const document = JSON.parse(readFileSync(new URL('../openapi/v1.json', import.meta.url), 'utf8')) as RawDocument;

const rawOperations = Object.entries(document.paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({ path, method: method.toUpperCase(), operation })),
);

const nonBlankSchemas = new Set(['PriceDriver']);

function makeNullable(schema: JsonSchema): JsonSchema {
  const types = [schema.type ?? 'string'].flat();
  return {
    ...schema,
    type: types.includes('null') ? types : [...types, 'null'],
    ...(schema.enum && { enum: [...schema.enum.filter((value) => value !== null), null] }),
  };
}

function simplifyType(type: string | string[]): string | string[] {
  const types = [type].flat();
  const isNumber = types.includes('number') || types.includes('integer');
  const simplified = isNumber ? types.filter((name) => name !== 'string') : types;
  return simplified.length === 1 ? simplified[0]! : simplified.toSorted((a, b) => Number(a === 'null') - Number(b === 'null'));
}

function resolveSchema(raw: RawSchema, seen: readonly string[] = []): JsonSchema {
  if (raw.$ref) {
    const name = raw.$ref.split('/').at(-1)!;

    if (seen.includes(name)) {
      return {};
    }

    const resolved = resolveSchema(document.components.schemas[name] ?? {}, [...seen, name]);

    if (nonBlankSchemas.has(name) && resolved.properties) {
      resolved.properties = Object.fromEntries(
        Object.entries(resolved.properties).map(([property, schema]) => [property, { ...schema, minLength: 1 }]),
      );
    }

    return resolved;
  }

  if (raw.oneOf) {
    const actual = raw.oneOf.find((option) => option.type !== 'null') ?? {};
    const resolved = resolveSchema(actual, seen);
    return raw.oneOf.length > 1 ? makeNullable(resolved) : resolved;
  }

  return {
    ...((raw.type ?? raw.enum) && { type: simplifyType(raw.type ?? 'string') }),
    ...(raw.format && !['int32', 'int64', 'double'].includes(raw.format) && { format: raw.format }),
    ...(raw.enum && { enum: raw.enum }),
    ...(raw.properties && {
      properties: Object.fromEntries(
        Object.entries(raw.properties).map(([name, property]) => [name, resolveSchema(property, seen)]),
      ),
    }),
    ...(raw.required && { required: raw.required }),
    ...(raw.items && { items: resolveSchema(raw.items, seen) }),
  };
}

function toOperation({ path, method, operation }: (typeof rawOperations)[number]): Operation {
  const parameters = (operation.parameters ?? []).map((parameter) => ({
    name: parameter.name,
    in: parameter.in,
    required: parameter.required ?? false,
    schema: resolveSchema(parameter.schema),
  }));
  const body = operation.requestBody?.content?.['application/json']?.schema;
  const success = Object.entries(operation.responses).find(([status]) => status.startsWith('2'))?.[1];
  const response = success?.content?.['application/json']?.schema;

  return {
    id: operation.operationId,
    method,
    path,
    parameters: parameters.filter((parameter) => parameter.in !== 'header'),
    acceptsIdempotencyKey: parameters.some((parameter) => parameter.name === 'X-Idempotency-Key'),
    ...(body && { body: resolveSchema(body) }),
    ...(response && { response: resolveSchema(response) }),
  };
}

export const operationIds = rawOperations.map(({ operation }) => operation.operationId);

export function getOperation(id: OperationId): Operation {
  const raw = rawOperations.find(({ operation }) => operation.operationId === id);

  if (!raw) {
    throw new Error(`The API document has no operation ${id}`);
  }

  return toOperation(raw);
}

export function matchOperation(method: string, path: string): Operation | undefined {
  const segments = path.toLowerCase().split('/');
  const matches = rawOperations.filter((raw) => {
    const template = raw.path.toLowerCase().split('/');
    return (
      raw.method === method &&
      template.length === segments.length &&
      template.every((segment, index) => segment.startsWith('{') || segment === segments[index])
    );
  });
  const mostSpecific = matches.toSorted((a, b) => a.path.split('{').length - b.path.split('{').length)[0];

  return mostSpecific && toOperation(mostSpecific);
}

export function isNullable(schema: JsonSchema): boolean {
  return [schema.type ?? []].flat().includes('null');
}

export function getValueType(schema: JsonSchema): string {
  return [schema.type ?? 'object'].flat().find((type) => type !== 'null') ?? 'object';
}
