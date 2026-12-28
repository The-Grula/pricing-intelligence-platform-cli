import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builtInCommands } from '../src/built-in-commands.ts';
import { getShape } from '../src/command-shape.ts';
import { commands, signedInOnlyOperations, signInPageOperations } from '../src/commands.ts';
import { builtIns, formatCommandHelp } from '../src/help.ts';
import { globalOptions } from '../src/input.ts';
import { getOptionTypes } from '../src/run-command.ts';
import { operationIds } from '../src/spec.ts';

test('every API operation has one command or a reason not to', () => {
  const covered = [...commands.map(({ operation }) => operation), ...signedInOnlyOperations, ...signInPageOperations, 'GetSignedInUser'];
  assert.deepEqual(covered.toSorted(), operationIds.toSorted());
});

test('exactly the paged lookup analytics count pages from 0', () => {
  const paged = commands.filter((definition) => getShape(definition).isPaged);
  assert.deepEqual(
    commands.filter(({ countsPagesFromZero }) => countsPagesFromZero),
    paged.filter(({ name }) => name.startsWith('lookup-analytics ')),
  );
});

test('command names are unique', () => {
  const names = [...commands, ...builtIns].map(({ name }) => name);
  assert.equal(new Set(names).size, names.length);
});

test('every built-in command is implemented', () => {
  assert.deepEqual(builtIns.map(({ name }) => name).toSorted(), Object.keys(builtInCommands).toSorted());
});

test('no two fields of a command share an option, and none hides a common option', () => {
  for (const definition of commands) {
    const shape = getShape(definition);
    const flags = shape.options.map(({ flag }) => flag);
    assert.equal(new Set(flags).size, flags.length, definition.name);
    const reserved = [...Object.keys(globalOptions), 'file', 'csv-file', 'driver', 'page', 'page-size', 'all', 'save-to', 'secret-file', 'idempotency-key'];
    assert.deepEqual(flags.filter((flag) => reserved.includes(flag)), [], definition.name);
    assert.ok(Object.keys(getOptionTypes(definition, shape)).length >= flags.length, definition.name);
  }
});

test('only GET requests and requests that store nothing count as reads', () => {
  const readsThatPost = commands.filter(({ effect }) => effect === 'read').filter((definition) => getShape(definition).operation.method !== 'GET');
  assert.deepEqual(
    readsThatPost.map(({ name }) => name),
    [
      'prices get',
      'prices get-many',
      'prices submit-job',
      'price-lists preview-mass-update',
      'price-files preview',
      'price-releases preview-import',
      'price-tests preview-import',
      'leakage-checks run',
      'impact-simulations run',
      'lookup-simulations run',
    ],
  );
  assert.deepEqual(
    commands.filter((definition) => definition.effect !== 'read' && getShape(definition).operation.method === 'GET'),
    [],
  );
});

test('every command has help with an example', () => {
  for (const definition of commands) {
    assert.match(formatCommandHelp(definition), new RegExp(`Example:\\n  grula ${definition.name}`));
  }
});
