import { builtInCommands } from './built-in-commands.ts';
import { commands } from './commands.ts';
import { CliError, ExitCode, invalidInput } from './errors.ts';
import { builtIns, formatBuiltInHelp, formatCommandHelp, formatGroupHelp, formatHelp } from './help.ts';
import { runCommand } from './run-command.ts';
import type { Runtime } from './runtime.ts';
import { packageVersion } from './session.ts';

function wantsHelp(args: string[]): boolean {
  const end = args.indexOf('--');
  return (end === -1 ? args : args.slice(0, end)).some((arg) => arg === '--help' || arg === '-h');
}

async function dispatch(args: string[], runtime: Runtime): Promise<void> {
  const [group, action] = args;

  if (group === undefined || group === '--help' || group === '-h' || group === 'help') {
    runtime.writeOutput(`${formatHelp(packageVersion)}\n`);
    return;
  }

  if (group === '--version') {
    runtime.writeOutput(`${packageVersion}\n`);
    return;
  }

  const fullName = `${group} ${action ?? ''}`.trim();
  const definition = commands.find(({ name }) => name === fullName);

  if (definition) {
    const rest = args.slice(2);

    if (wantsHelp(rest)) {
      runtime.writeOutput(`${formatCommandHelp(definition)}\n`);
      return;
    }

    await runCommand(definition, rest, runtime);
    return;
  }

  const builtIn = builtIns.find(({ name }) => name === fullName) ?? builtIns.find(({ name }) => name === group);

  if (builtIn) {
    const rest = args.slice(builtIn.name.split(' ').length);

    if (wantsHelp(rest)) {
      runtime.writeOutput(`${formatBuiltInHelp(builtIn)}\n`);
      return;
    }

    await builtInCommands[builtIn.name]!(rest, runtime);
    return;
  }

  const isGroup = [...commands, ...builtIns].some(({ name }) => name.startsWith(`${group} `));

  if (isGroup && (action === undefined || wantsHelp(args))) {
    runtime.writeOutput(`${formatGroupHelp(group)}\n`);
    return;
  }

  throw invalidInput(`There is no command "${fullName}".`, { hint: isGroup ? `Run "grula ${group} --help".` : 'Run "grula --help".' });
}

export async function run(args: string[], runtime: Runtime): Promise<ExitCode> {
  try {
    await dispatch(args, runtime);
    return ExitCode.Success;
  } catch (error) {
    const known =
      error instanceof CliError
        ? error
        : new CliError(ExitCode.Unexpected, 'unexpected', error instanceof Error ? error.message : String(error));
    runtime.writeError(`${known.toJson()}\n`);
    return known.exitCode;
  }
}
