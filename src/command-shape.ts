import type { CommandDefinition } from './commands.ts';
import { getOperation, getValueType, isNullable, type JsonSchema, type Operation, type OperationId, type Parameter } from './spec.ts';

export interface CommandOption {
  flag: string;
  property: string;
  location: 'query' | 'body';
  schema: JsonSchema;
  isRequired: boolean;
}

export interface CommandShape {
  operation: Operation;
  positionals: { label: string; parameter: Parameter }[];
  options: CommandOption[];
  fileOnlyFields: string[];
  acceptsFile: boolean;
  acceptsCsv: boolean;
  takesDrivers: boolean;
  isPaged: boolean;
  isCsvExport: boolean;
  organizationInPath: boolean;
  categoryFieldFromPath?: string;
  environmentIn?: 'query' | 'body';
}

const flagNames: Record<string, string> = {
  currencyThreeLetterCode: 'currency',
  currencyThreeLetterIsoCode: 'currency',
  currencyCode: 'currency',
  pricingDate: 'date',
  searchTerm: 'search',
  searchQuery: 'search',
  fromDate: 'from',
  toDate: 'to',
  isEnabled: 'enabled',
  isPassThrough: 'pass-through',
  priceAdjustmentPolicyCategoryId: 'category-id',
  pricingPolicyIds: 'price-list-id',
  priceListIds: 'price-list-id',
  driverItemIds: 'driver-item-id',
  completeDocuments: 'complete-document',
  customerNumbers: 'customer-number',
  discountId: 'price-adjustment-id',
};

const pagingParameters = ['pageIndex', 'itemsPerPage'];
const csvExports: OperationId[] = ['ExportPriceFile', 'ExportPriceTests', 'ExportRebatePurchases'];
const categoryIdField = 'priceAdjustmentPolicyCategoryId';

export function toFlag(property: string): string {
  return flagNames[property] ?? property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function isFlagValue(schema: JsonSchema): boolean {
  const type = getValueType(schema);
  return type === 'array' ? getValueType(schema.items ?? {}) === 'string' : type !== 'object';
}

export function getShape(definition: CommandDefinition): CommandShape {
  const operation = getOperation(definition.operation);
  const pathParameters = operation.parameters.filter((parameter) => parameter.in === 'path');
  const queryParameters = operation.parameters.filter((parameter) => parameter.in === 'query');
  const bodyFields = Object.entries(operation.body?.properties ?? {});
  const categoryFieldFromPath =
    pathParameters.some(({ name }) => name === 'categoryId') && bodyFields.some(([name]) => name === categoryIdField) ? categoryIdField : undefined;
  const fieldsFromElsewhere = ['environmentId', 'csv', categoryFieldFromPath];
  const ownFields = bodyFields.filter(([name]) => !fieldsFromElsewhere.includes(name));
  const takesDrivers = ownFields.some(([name]) => name === 'priceDrivers');
  const isRequired = (name: string, schema: JsonSchema, required: boolean): boolean =>
    required && !isNullable(schema) && getValueType(schema) !== 'array' && !(name === 'version' && definition.fetchesReleaseVersion);

  const options: CommandOption[] = [
    ...queryParameters
      .filter(({ name }) => name !== 'environmentId' && !pagingParameters.includes(name))
      .map(({ name, schema, required }) => ({
        flag: toFlag(name),
        property: name,
        location: 'query' as const,
        schema,
        isRequired: isRequired(name, schema, required),
      })),
    ...ownFields
      .filter(([, schema]) => isFlagValue(schema))
      .map(([name, schema]) => ({
        flag: toFlag(name),
        property: name,
        location: 'body' as const,
        schema,
        isRequired: isRequired(name, schema, operation.body?.required?.includes(name) ?? false),
      })),
  ];
  const environmentIn = queryParameters.some(({ name }) => name === 'environmentId')
    ? 'query'
    : bodyFields.some(([name]) => name === 'environmentId')
      ? 'body'
      : undefined;

  return {
    operation,
    positionals: pathParameters
      .filter(({ name }) => name !== 'organizationId')
      .map((parameter) => ({ label: toFlag(parameter.name), parameter })),
    options,
    fileOnlyFields: ownFields.filter(([name, schema]) => !isFlagValue(schema) && name !== 'priceDrivers').map(([name]) => name),
    acceptsFile: ownFields.length > 0,
    acceptsCsv: bodyFields.some(([name]) => name === 'csv'),
    takesDrivers,
    isPaged: queryParameters.some(({ name }) => name === 'pageIndex'),
    isCsvExport: csvExports.includes(definition.operation),
    organizationInPath: pathParameters.some(({ name }) => name === 'organizationId'),
    ...(categoryFieldFromPath && { categoryFieldFromPath }),
    ...(environmentIn && { environmentIn }),
  };
}

export function getBodySchema(shape: CommandShape): JsonSchema | undefined {
  const { body } = shape.operation;

  if (!body?.properties) {
    return undefined;
  }

  return {
    ...body,
    properties: Object.fromEntries(Object.entries(body.properties).filter(([name]) => name !== shape.categoryFieldFromPath)),
    required: (body.required ?? []).filter(
      (name) => name !== 'environmentId' && name !== shape.categoryFieldFromPath && !isNullable(body.properties?.[name] ?? {}),
    ),
  };
}
