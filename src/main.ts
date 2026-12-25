#!/usr/bin/env node
import { writeSync } from 'node:fs';
import { buffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { run } from './cli.ts';

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
});

process.exitCode = await run(process.argv.slice(2), {
  env: process.env,
  readStdin: () => buffer(process.stdin),
  isStdinInteractive: process.stdin.isTTY === true,
  writeOutput: (text) => {
    process.stdout.write(text);
  },
  writeError: (text) => {
    writeSync(2, text);
  },
  sleep: async (milliseconds) => {
    await sleep(milliseconds);
  },
});
