import { type CommandOption, type CommandShape, getShape } from './command-shape.ts';
import { type CommandDefinition, commands, type Effect } from './commands.ts';
import { getValueType } from './spec.ts';
import { isEndDate } from './validation.ts';

export interface BuiltInHelp {
  name: string;
  usage: string;
  summary: string;
}

export const builtIns: BuiltInHelp[] = [
  { name: 'auth login', usage: 'grula auth login < token-file', summary: 'Check a Personal Access Token read from stdin and save it.' },
  { name: 'auth status', usage: 'grula auth status', summary: 'Show who the token belongs to, and the Organizations, Roles and Environments it can reach.' },
  { name: 'auth logout', usage: 'grula auth logout', summary: 'Delete the saved token from this computer. It is not revoked.' },
  { name: 'config show', usage: 'grula config show', summary: 'Show the saved defaults and where they are stored.' },
  { name: 'config set', usage: 'grula config set <environment|organization> <id>', summary: 'Save a default Environment or Organization.' },
  { name: 'config unset', usage: 'grula config unset <environment|organization>', summary: 'Remove a saved default.' },
  { name: 'commands', usage: 'grula commands', summary: 'List every command as JSON.' },
  { name: 'schema', usage: 'grula schema <command> [--response]', summary: 'Print the JSON Schema of the --file a command takes, or of its response.' },
  { name: 'skill', usage: 'grula skill', summary: 'Print the guide for AI agents.' },
  {
    name: 'api',
    usage: 'grula api <method> <path> [--query name=value ...] [--file body.json]',
    summary: 'Send a request to any API path, for what has no command yet.',
  },
];

const effectNotes: Record<Effect, string> = {
  read: 'Reads only.',
  change: 'Makes a change, but not to live prices.',
  'live-change': 'Changes live prices. Without --yes nothing is sent and the request is shown.',
};

function describeValue({ schema }: CommandOption): string {
  const isList = getValueType(schema) === 'array';
  const valueSchema = isList ? (schema.items ?? {}) : schema;
  const type = getValueType(valueSchema);

  if (type === 'boolean') return '';
  if (valueSchema.enum) return `<${valueSchema.enum.filter((value) => value !== null).join('|')}>`;
  if (type === 'number' || type === 'integer') return '<number>';
  if (valueSchema.format === 'uuid') return '<id>';
  if (valueSchema.format) return '<date>';
  return '<text>';
}

function getOptionRows(definition: CommandDefinition, shape: CommandShape): [string, string][] {
  const rows: [string, string][] = shape.options.map((option) => {
    const notes = [
      ...(option.isRequired ? ['required'] : []),
      ...(getValueType(option.schema) === 'array' ? ['can be repeated'] : []),
      ...(getValueType(option.schema) === 'boolean' ? [`or --no-${option.flag}`] : []),
      ...(option.property === 'version' ? [definition.fetchesReleaseVersion ? 'the current version if left out' : 'from the get command'] : []),
      ...(isEndDate(option.property) ? ['a date without a time includes that whole day (UTC)'] : []),
      ...(option.property === 'pricingVersion' ? ['from the preview'] : []),
    ];
    return [`--${option.flag} ${describeValue(option)}`.trim(), notes.join(', ')];
  });

  if (shape.takesDrivers) rows.unshift(['--driver <Name=Value>', 'required, can be repeated']);
  if (shape.acceptsCsv) rows.push(['--csv-file <path|->', 'required, UTF-8']);
  if (shape.acceptsFile) {
    const fields = shape.fileOnlyFields.length > 0 ? `. Only here: ${shape.fileOnlyFields.join(', ')}` : '';
    rows.push(['--file <path|->', `JSON fields; options win${fields}`]);
  }
  if (definition.returnsSecret) rows.push(['--secret-file <path>', 'required, a file that does not exist yet']);
  if (shape.isPaged) rows.push(['--page <number>', 'default 1'], ['--page-size <number>', 'default 50, at most 100'], ['--all', 'every page']);
  if (shape.isCsvExport) rows.push(['--save-to <path>', 'write the file here instead of to stdout']);
  if (shape.environmentIn) rows.push(['--environment <id>', 'default: GRULA_ENVIRONMENT_ID, then the saved default']);
  rows.push(['--organization <id>', 'default: GRULA_ORGANIZATION_ID, then the saved default']);
  if (shape.operation.acceptsIdempotencyKey) rows.push(['--idempotency-key <id>', 'reuse the key of a failed attempt to repeat it safely']);
  if (definition.effect === 'live-change') rows.push(['--yes', 'confirm a change to live prices']);
  rows.push(['--output <json|table>', 'default json']);

  return rows;
}

function formatRows(rows: [string, string][]): string {
  const width = Math.min(44, Math.max(...rows.map(([name]) => name.length)));
  return rows.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`.trimEnd()).join('\n');
}

export function getUsage(definition: CommandDefinition): string {
  const positionals = getShape(definition).positionals.map(({ label }) => ` <${label}>`);
  return `grula ${definition.name}${positionals.join('')} [options]`;
}

function getExample(definition: CommandDefinition, shape: CommandShape): string {
  const positionals = shape.positionals.map(({ label }) => `<${label}>`);
  const required = shape.options.filter(({ isRequired }) => isRequired);
  const generated = [
    ...positionals,
    ...(shape.fileOnlyFields.length > 0 ? ['--file body.json'] : required.map((option) => `--${option.flag} ${describeValue(option)}`.trim())),
    ...(shape.acceptsCsv ? ['--csv-file prices.csv'] : []),
    ...(definition.effect === 'live-change' ? ['--yes'] : []),
  ];

  return `grula ${definition.name} ${definition.example ?? generated.join(' ')}`.trim();
}

export function formatCommandHelp(definition: CommandDefinition): string {
  const shape = getShape(definition);

  return [
    definition.summary,
    `Usage: ${getUsage(definition)}`,
    `Options:\n${formatRows(getOptionRows(definition, shape))}`,
    `Example:\n  ${getExample(definition, shape)}`,
    `${effectNotes[definition.effect]}\nAPI: ${definition.operation}, ${shape.operation.method} ${shape.operation.path}`,
  ].join('\n\n');
}

export function formatBuiltInHelp({ summary, usage }: BuiltInHelp): string {
  return `${summary}\n\nUsage: ${usage}`;
}

export function formatGroupHelp(group: string): string {
  const rows = [...commands, ...builtIns]
    .filter(({ name }) => name.startsWith(`${group} `))
    .map(({ name, summary }): [string, string] => [name, summary]);
  return `Commands:\n${formatRows(rows)}\n\nRun "grula <command> --help" for its options.`;
}

export function formatHelp(version: string): string {
  const groups = [...new Set(commands.map(({ name }) => name.split(' ')[0]!))];
  const rows = groups.map((group): [string, string] => [
    group,
    commands
      .filter(({ name }) => name.startsWith(`${group} `))
      .map(({ name }) => name.slice(group.length + 1))
      .join(', '),
  ]);

  return [
    `Grula command line ${version}`,
    'Usage: grula <command> [options]',
    `Commands:\n${formatRows(rows)}`,
    `Tools:\n${formatRows(builtIns.map(({ name, summary }) => [name, summary]))}`,
    [
      'Environment variables:',
      formatRows([
        ['GRULA_TOKEN', 'Personal Access Token; wins over the saved one'],
        ['GRULA_ENVIRONMENT_ID', 'Environment to use'],
        ['GRULA_ORGANIZATION_ID', 'Organization to use'],
        ['GRULA_READ_ONLY', '1 refuses every change'],
        ['GRULA_API_URL', 'default https://api.grula.net'],
        ['GRULA_CONFIG_DIR', 'where the saved token and defaults are kept'],
      ]),
    ].join('\n'),
    [
      'Exit codes:',
      formatRows([
        ['0', 'success, also when no price was found'],
        ['1', 'unexpected failure'],
        ['2', 'invalid input'],
        ['3', 'token missing or not accepted'],
        ['4', 'not permitted'],
        ['5', 'not found, or the feature is switched off'],
        ['6', 'conflict: get the item again'],
        ['7', 'rate limited or unreachable'],
        ['8', 'a change to live prices needs --yes'],
      ]),
    ].join('\n'),
    'AI agents: run "grula skill" first.',
  ].join('\n\n');
}
