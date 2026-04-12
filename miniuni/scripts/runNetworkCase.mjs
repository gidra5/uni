#!/usr/bin/env node

import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');

const takeValue = (args, index, flag) => {
  const value = args[index + 1];
  if (value === undefined) {
    throw new Error(`missing value for ${flag}`);
  }
  return value;
};

const parseArgs = (argv) => {
  const options = {
    file: './examples/network.unim',
    size: 32,
    count: 1000,
    processingLatency: 0,
    routingLatency: 0,
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    switch (arg) {
      case '--file':
        options.file = takeValue(argv, index, arg);
        index++;
        break;
      case '--size':
        options.size = Number(takeValue(argv, index, arg));
        index++;
        break;
      case '--count':
        options.count = Number(takeValue(argv, index, arg));
        index++;
        break;
      case '--processing-latency':
        options.processingLatency = Number(takeValue(argv, index, arg));
        index++;
        break;
      case '--routing-latency':
        options.routingLatency = Number(takeValue(argv, index, arg));
        index++;
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }

  if (!Number.isInteger(options.size) || options.size < 2) {
    throw new Error(
      `expected integer size >= 2 for network example, got ${options.size}`
    );
  }
  if (!Number.isInteger(options.count) || options.count < 0) {
    throw new Error(`expected non-negative integer count, got ${options.count}`);
  }
  if (
    !Number.isFinite(options.processingLatency) ||
    options.processingLatency < 0
  ) {
    throw new Error(
      `expected non-negative processing latency, got ${options.processingLatency}`
    );
  }
  if (!Number.isFinite(options.routingLatency) || options.routingLatency < 0) {
    throw new Error(
      `expected non-negative routing latency, got ${options.routingLatency}`
    );
  }

  return options;
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const evaluateModulePath = path.resolve(rootDir, 'dist/evaluate/index.js');

  if (!existsSync(evaluateModulePath)) {
    throw new Error(
      `missing build output at ${evaluateModulePath}. Run "npm run build" first.`
    );
  }

  const { evaluateEntryFile } = await import(
    pathToFileURL(evaluateModulePath).href
  );
  const resolvedFile = path.resolve(rootDir, options.file);
  const argv = [
    options.size,
    options.count,
    options.processingLatency,
    options.routingLatency,
  ].map(String);

  const pending = evaluateEntryFile(resolvedFile, argv);
  if (pending && typeof pending.catch === 'function') {
    pending.catch((error) => {
      console.error(error instanceof Error ? error.stack ?? error.message : error);
      process.exitCode = 1;
    });
  }
};

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
