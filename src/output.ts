import { invalidInput } from './errors.ts';
import { getText, type OptionValues } from './input.ts';
import type { Runtime } from './runtime.ts';

export type OutputFormat = 'json' | 'table';

export function getOutputFormat(values: OptionValues): OutputFormat {
  const format = getText(values, 'output') ?? 'json';

  if (format !== 'json' && format !== 'table') {
    throw invalidInput('--output must be json or table.');
  }

  return format;
}

function toCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatRows(header: string[], rows: string[][]): string {
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => row[column]?.length ?? 0)));
  return [header, ...rows].map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join('  ').trimEnd()).join('\n');
}

export function formatTable(value: unknown): string {
  const list = isRecord(value) && Array.isArray(value.items) && 'pageIndex' in value ? value.items : value;

  if (Array.isArray(list)) {
    if (!list.every(isRecord)) return list.map(toCell).join('\n');
    if (list.length === 0) return '(none)';

    const columns = [...new Set(list.flatMap((row) => Object.keys(row)))];
    return formatRows(columns, list.map((row) => columns.map((column) => toCell(row[column]))));
  }

  if (isRecord(list)) {
    return formatRows(['field', 'value'], Object.entries(list).map(([name, field]) => [name, toCell(field)]));
  }

  return toCell(list);
}

export function writeValue(runtime: Runtime, value: unknown, format: OutputFormat): void {
  runtime.writeOutput(`${format === 'table' ? formatTable(value) : JSON.stringify(value)}\n`);
}
