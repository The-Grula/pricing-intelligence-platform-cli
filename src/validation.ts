import { getValueType, isNullable, type JsonSchema } from './spec.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function isUuid(value: string): boolean {
  return uuidPattern.test(value);
}

export function isDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return datePattern.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function isEndDate(property: string): boolean {
  return ['toDate', 'validTo', 'newValidTo'].includes(property);
}

export function toEndOfDay(date: string): string {
  return `${date}T23:59:59.999Z`;
}

export function includeWholeEndDays(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(includeWholeEndDays);
  if (!isPlainObject(value)) return value;

  return Object.fromEntries(
    Object.entries(value).map(([property, field]) => [
      property,
      isEndDate(property) && typeof field === 'string' && isDate(field) ? toEndOfDay(field) : includeWholeEndDays(field),
    ]),
  );
}

function isDateTime(value: string): boolean {
  const day = value.slice(0, 10);
  return isDate(day) && (value.length === 10 || (value[10] === 'T' && !Number.isNaN(Date.parse(value))));
}

function describeFormatProblem(value: string, schema: JsonSchema): string | undefined {
  if (schema.format === 'uuid' && !isUuid(value)) return 'must be a UUID';
  if (schema.format === 'date' && !isDate(value)) return 'must be a date like 2026-12-31';
  if (schema.format === 'date-time' && !isDateTime(value)) return 'must be a date like 2026-12-31 or 2026-12-31T00:00:00Z';
  if (schema.minLength && value.trim().length < schema.minLength) return 'must not be blank';
  return undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function findProblems(value: unknown, schema: JsonSchema, name = ''): Record<string, string> {
  const label = name || 'body';

  if (value === null || value === undefined) {
    return isNullable(schema) ? {} : { [label]: 'is required' };
  }

  if (schema.enum && !schema.enum.includes(value as string)) {
    return { [label]: `must be one of ${schema.enum.filter((option) => option !== null).join(', ')}` };
  }

  switch (getValueType(schema)) {
    case 'object': {
      if (!isPlainObject(value)) return { [label]: 'must be an object' };
      if (!schema.properties) return {};

      const prefix = name ? `${name}.` : '';
      const problems: Record<string, string> = {};

      for (const property of Object.keys(value)) {
        if (!(property in schema.properties)) problems[`${prefix}${property}`] = 'is not a known field';
      }

      for (const [property, propertySchema] of Object.entries(schema.properties)) {
        const isMissing = value[property] === undefined;
        if (isMissing && !schema.required?.includes(property)) continue;
        Object.assign(problems, findProblems(value[property], propertySchema, `${prefix}${property}`));
      }

      return problems;
    }
    case 'array':
      if (!Array.isArray(value)) return { [label]: 'must be a list' };
      return Object.assign({}, ...value.map((item, index) => findProblems(item, schema.items ?? {}, `${name}[${index}]`))) as Record<string, string>;
    case 'integer':
      return Number.isInteger(value) ? {} : { [label]: 'must be a whole number' };
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? {} : { [label]: 'must be a number' };
    case 'boolean':
      return typeof value === 'boolean' ? {} : { [label]: 'must be true or false' };
    default: {
      if (typeof value !== 'string') return { [label]: 'must be text' };
      const problem = describeFormatProblem(value, schema);
      return problem ? { [label]: problem } : {};
    }
  }
}
