#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const runCaseScript = path.resolve(scriptDir, 'runNetworkCase.mjs');
const timeBin = '/usr/bin/time';

const DEFAULT_SIZE_SAMPLES = [2, 4, 8, 12, 16, 20, 24, 28, 32];
const DEFAULT_COUNT_SAMPLES = [1, 10, 25, 50, 100, 200, 400, 600, 800, 1000];

const takeValue = (args, index, flag) => {
  const value = args[index + 1];
  if (value === undefined) {
    throw new Error(`missing value for ${flag}`);
  }
  return value;
};

const parseIntegerList = (raw, label) => {
  const values = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => Number(part));

  if (values.length === 0) {
    throw new Error(`expected at least one numeric value for ${label}`);
  }
  if (values.some((value) => !Number.isInteger(value))) {
    throw new Error(`expected comma-separated integers for ${label}`);
  }

  return values;
};

const parseArgs = (argv) => {
  const options = {
    file: './examples/network.unim',
    maxSize: 32,
    maxCount: 1000,
    sizeSamples: DEFAULT_SIZE_SAMPLES,
    countSamples: DEFAULT_COUNT_SAMPLES,
    repetitions: 1,
    processingLatency: 0,
    routingLatency: 0,
    targetMs: 10_000,
    minCombinedR2: 0.92,
    output: '',
    markdown: '',
    assertTarget: false,
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    switch (arg) {
      case '--file':
        options.file = takeValue(argv, index, arg);
        index++;
        break;
      case '--max-size':
        options.maxSize = Number(takeValue(argv, index, arg));
        index++;
        break;
      case '--max-count':
        options.maxCount = Number(takeValue(argv, index, arg));
        index++;
        break;
      case '--size-samples':
        options.sizeSamples = parseIntegerList(takeValue(argv, index, arg), arg);
        index++;
        break;
      case '--count-samples':
        options.countSamples = parseIntegerList(takeValue(argv, index, arg), arg);
        index++;
        break;
      case '--repetitions':
        options.repetitions = Number(takeValue(argv, index, arg));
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
      case '--target-ms':
        options.targetMs = Number(takeValue(argv, index, arg));
        index++;
        break;
      case '--min-combined-r2':
        options.minCombinedR2 = Number(takeValue(argv, index, arg));
        index++;
        break;
      case '--output':
        options.output = takeValue(argv, index, arg);
        index++;
        break;
      case '--markdown':
        options.markdown = takeValue(argv, index, arg);
        index++;
        break;
      case '--assert-target':
        options.assertTarget = true;
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }

  if (!Number.isInteger(options.maxSize) || options.maxSize < 2) {
    throw new Error(
      `expected integer --max-size >= 2 for network example, got ${options.maxSize}`
    );
  }
  if (!Number.isInteger(options.maxCount) || options.maxCount < 0) {
    throw new Error(
      `expected non-negative integer --max-count, got ${options.maxCount}`
    );
  }
  if (!Number.isInteger(options.repetitions) || options.repetitions <= 0) {
    throw new Error(
      `expected positive integer --repetitions, got ${options.repetitions}`
    );
  }
  if (!Number.isFinite(options.targetMs) || options.targetMs <= 0) {
    throw new Error(`expected positive --target-ms, got ${options.targetMs}`);
  }
  if (
    !Number.isFinite(options.minCombinedR2) ||
    options.minCombinedR2 < 0 ||
    options.minCombinedR2 > 1
  ) {
    throw new Error(
      `expected --min-combined-r2 in [0, 1], got ${options.minCombinedR2}`
    );
  }

  return options;
};

const normalizeSamples = (values, maxValue, minValue) => {
  const filtered = values.filter(
    (value) =>
      Number.isInteger(value) && value >= minValue && value <= maxValue
  );
  filtered.push(maxValue);
  return [...new Set(filtered)].sort((left, right) => left - right);
};

const buildCases = (options) => {
  const sizes = normalizeSamples(options.sizeSamples, options.maxSize, 2);
  const counts = normalizeSamples(options.countSamples, options.maxCount, 1);
  const byKey = new Map();

  for (const size of sizes) {
    byKey.set(`${size}:${options.maxCount}`, {
      sweep: 'size',
      size,
      count: options.maxCount,
    });
  }

  for (const count of counts) {
    byKey.set(`${options.maxSize}:${count}`, {
      sweep: 'count',
      size: options.maxSize,
      count,
    });
  }

  return [...byKey.values()].sort((left, right) => {
    if (left.size !== right.size) return left.size - right.size;
    return left.count - right.count;
  });
};

const median = (values) => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return sorted[middle];
};

const formatNumber = (value, digits = 2) => value.toFixed(digits);

const parseTimeReport = (input) => {
  const values = Object.create(null);

  for (const line of input.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const [key, rawValue] = trimmed.split('=');
    if (!key || rawValue === undefined) {
      throw new Error(`unexpected time output line: ${line}`);
    }
    values[key] = rawValue;
  }

  const wallSeconds = Number(values.elapsed_seconds);
  const userSeconds = Number(values.user_seconds);
  const systemSeconds = Number(values.system_seconds);
  const maxRssKb = Number(values.max_rss_kb);

  if (
    [wallSeconds, userSeconds, systemSeconds, maxRssKb].some(
      (value) => !Number.isFinite(value)
    )
  ) {
    throw new Error(`invalid time output: ${input}`);
  }

  return {
    wallMs: wallSeconds * 1000,
    cpuUserMs: userSeconds * 1000,
    cpuSystemMs: systemSeconds * 1000,
    maxRssKb,
  };
};

const runChildCase = async (options, testCase) => {
  if (!existsSync(timeBin)) {
    throw new Error(`missing benchmark dependency: ${timeBin}`);
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'miniuni-network-case-'));
  const reportPath = path.join(tempDir, 'time.txt');
  const stderrChunks = [];

  try {
    const childArgs = [
      '-f',
      'elapsed_seconds=%e\nuser_seconds=%U\nsystem_seconds=%S\nmax_rss_kb=%M',
      '-o',
      reportPath,
      process.execPath,
      runCaseScript,
      '--file',
      options.file,
      '--size',
      String(testCase.size),
      '--count',
      String(testCase.count),
      '--processing-latency',
      String(options.processingLatency),
      '--routing-latency',
      String(options.routingLatency),
    ];

    await new Promise((resolve, reject) => {
      const child = spawn(timeBin, childArgs, {
        cwd: rootDir,
        stdio: ['ignore', 'ignore', 'pipe'],
      });

      child.stderr.on('data', (chunk) => {
        stderrChunks.push(String(chunk));
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(
            new Error(
              [
                `benchmark child failed for size=${testCase.size} count=${testCase.count}`,
                stderrChunks.join('').trim(),
              ]
                .filter(Boolean)
                .join('\n')
            )
          );
          return;
        }
        resolve();
      });
    });

    const parsed = parseTimeReport(await readFile(reportPath, 'utf8'));
    return {
      file: options.file,
      size: testCase.size,
      count: testCase.count,
      processingLatency: options.processingLatency,
      routingLatency: options.routingLatency,
      wallMs: parsed.wallMs,
      cpuUserMs: parsed.cpuUserMs,
      cpuSystemMs: parsed.cpuSystemMs,
      maxRssKb: parsed.maxRssKb,
      rssAfterBytes: 0,
      heapUsedAfterBytes: 0,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
};

const aggregateRuns = (testCase, runs) => {
  const cpuTotals = runs.map((run) => run.cpuUserMs + run.cpuSystemMs);
  return {
    ...testCase,
    repetitions: runs.length,
    runs,
    wallMs: median(runs.map((run) => run.wallMs)),
    cpuMs: median(cpuTotals),
    cpuUserMs: median(runs.map((run) => run.cpuUserMs)),
    cpuSystemMs: median(runs.map((run) => run.cpuSystemMs)),
    maxRssKb: Math.max(...runs.map((run) => run.maxRssKb)),
    rssAfterBytes: Math.max(...runs.map((run) => run.rssAfterBytes)),
    heapUsedAfterBytes: Math.max(...runs.map((run) => run.heapUsedAfterBytes)),
  };
};

const runBenchmarkCase = async (options, testCase) => {
  const runs = [];
  for (let index = 0; index < options.repetitions; index++) {
    runs.push(await runChildCase(options, testCase));
  }
  return aggregateRuns(testCase, runs);
};

const linearFit = (points, xSelector, ySelector) => {
  if (points.length < 2) return null;

  const xs = points.map(xSelector);
  const ys = points.map(ySelector);
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;

  let numerator = 0;
  let denominator = 0;

  for (let index = 0; index < xs.length; index++) {
    numerator += (xs[index] - meanX) * (ys[index] - meanY);
    denominator += (xs[index] - meanX) ** 2;
  }

  if (denominator === 0) return null;

  const slope = numerator / denominator;
  const intercept = meanY - slope * meanX;
  const predictions = xs.map((x) => intercept + slope * x);
  const rSquared = computeRSquared(ys, predictions);

  return { slope, intercept, rSquared };
};

const solve3x3 = (matrix, vector) => {
  const augmented = matrix.map((row, rowIndex) => [...row, vector[rowIndex]]);

  for (let pivot = 0; pivot < 3; pivot++) {
    let maxRow = pivot;
    for (let row = pivot + 1; row < 3; row++) {
      if (Math.abs(augmented[row][pivot]) > Math.abs(augmented[maxRow][pivot])) {
        maxRow = row;
      }
    }

    if (Math.abs(augmented[maxRow][pivot]) < 1e-9) {
      return null;
    }

    [augmented[pivot], augmented[maxRow]] = [
      augmented[maxRow],
      augmented[pivot],
    ];

    const divisor = augmented[pivot][pivot];
    for (let column = pivot; column < 4; column++) {
      augmented[pivot][column] /= divisor;
    }

    for (let row = 0; row < 3; row++) {
      if (row === pivot) continue;
      const factor = augmented[row][pivot];
      for (let column = pivot; column < 4; column++) {
        augmented[row][column] -= factor * augmented[pivot][column];
      }
    }
  }

  return augmented.map((row) => row[3]);
};

const computeRSquared = (actual, predicted) => {
  const mean = actual.reduce((sum, value) => sum + value, 0) / actual.length;
  const total = actual.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  if (total === 0) return 1;
  const residual = actual.reduce(
    (sum, value, index) => sum + (value - predicted[index]) ** 2,
    0
  );
  return 1 - residual / total;
};

const combinedFit = (points) => {
  if (points.length < 3) return null;

  const xtx = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const xty = [0, 0, 0];

  for (const point of points) {
    const features = [point.size ** 2, point.count, 1];
    for (let row = 0; row < 3; row++) {
      xty[row] += features[row] * point.wallMs;
      for (let column = 0; column < 3; column++) {
        xtx[row][column] += features[row] * features[column];
      }
    }
  }

  const solved = solve3x3(xtx, xty);
  if (!solved) return null;

  const [sizeSquared, count, constant] = solved;
  const actual = points.map((point) => point.wallMs);
  const predicted = points.map(
    (point) => sizeSquared * point.size ** 2 + count * point.count + constant
  );

  return {
    coefficients: { sizeSquared, count, constant },
    rSquared: computeRSquared(actual, predicted),
  };
};

const buildMarkdown = (report) => {
  const lines = [
    '# Network Benchmark Report',
    '',
    `Generated: ${report.generatedAt}`,
    '',
    '## Goal',
    '',
    `- Worst sampled case at or below ${report.target.targetMs} ms`,
    `- Combined fit for wall time against size^2 + count with R^2 >= ${report.target.minCombinedR2}`,
    '',
    '## Result',
    '',
    `- target met: ${report.summary.targetMet ? 'yes' : 'no'}`,
    `- time target met: ${report.summary.timeTargetMet ? 'yes' : 'no'}`,
    `- complexity proxy met: ${report.summary.complexityProxyMet ? 'yes' : 'no'}`,
    `- worst case: size=${report.summary.worstCase.size}, count=${report.summary.worstCase.count}, wall=${formatNumber(report.summary.worstCase.wallMs)} ms, cpu=${formatNumber(report.summary.worstCase.cpuMs)} ms, max rss=${report.summary.worstCase.maxRssKb} kb`,
  ];

  if (report.summary.combinedFit) {
    lines.push(
      `- combined fit: wall ~= ${formatNumber(report.summary.combinedFit.coefficients.sizeSquared, 4)} * size^2 + ${formatNumber(report.summary.combinedFit.coefficients.count, 4)} * count + ${formatNumber(report.summary.combinedFit.coefficients.constant, 2)} (R^2=${formatNumber(report.summary.combinedFit.rSquared, 4)})`
    );
  } else {
    lines.push('- combined fit: unavailable');
  }

  if (report.summary.sizeFit) {
    lines.push(
      `- size sweep fit: wall ~= ${formatNumber(report.summary.sizeFit.slope, 4)} * size^2 + ${formatNumber(report.summary.sizeFit.intercept, 2)} (R^2=${formatNumber(report.summary.sizeFit.rSquared, 4)})`
    );
  }
  if (report.summary.countFit) {
    lines.push(
      `- count sweep fit: wall ~= ${formatNumber(report.summary.countFit.slope, 4)} * count + ${formatNumber(report.summary.countFit.intercept, 2)} (R^2=${formatNumber(report.summary.countFit.rSquared, 4)})`
    );
  }

  lines.push('', '## Samples', '', '| sweep | size | count | wall ms | cpu ms | max rss kb |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');

  for (const testCase of report.cases) {
    lines.push(
      `| ${testCase.sweep} | ${testCase.size} | ${testCase.count} | ${formatNumber(testCase.wallMs)} | ${formatNumber(testCase.cpuMs)} | ${testCase.maxRssKb} |`
    );
  }

  return `${lines.join('\n')}\n`;
};

const ensureParent = async (targetPath) => {
  if (!targetPath) return;
  await mkdir(path.dirname(targetPath), { recursive: true });
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const cases = buildCases(options);
  const results = [];

  for (const testCase of cases) {
    results.push(await runBenchmarkCase(options, testCase));
  }

  const sizeSweep = results.filter((testCase) => testCase.sweep === 'size');
  const countSweep = results.filter((testCase) => testCase.sweep === 'count');
  const worstCase = results.reduce((worst, current) =>
    current.wallMs > worst.wallMs ? current : worst
  );
  const sizeFit = linearFit(sizeSweep, (point) => point.size ** 2, (point) => point.wallMs);
  const countFit = linearFit(countSweep, (point) => point.count, (point) => point.wallMs);
  const fit = combinedFit(results);
  const timeTargetMet = worstCase.wallMs <= options.targetMs;
  const complexityProxyMet =
    fit !== null &&
    fit.rSquared >= options.minCombinedR2 &&
    fit.coefficients.sizeSquared >= 0 &&
    fit.coefficients.count >= 0;
  const targetMet = timeTargetMet && complexityProxyMet;

  const report = {
    generatedAt: new Date().toISOString(),
    target: {
      file: options.file,
      maxSize: options.maxSize,
      maxCount: options.maxCount,
      targetMs: options.targetMs,
      minCombinedR2: options.minCombinedR2,
      repetitions: options.repetitions,
      processingLatency: options.processingLatency,
      routingLatency: options.routingLatency,
    },
    summary: {
      targetMet,
      timeTargetMet,
      complexityProxyMet,
      worstCase,
      combinedFit: fit,
      sizeFit,
      countFit,
    },
    cases: results,
  };

  const markdown = buildMarkdown(report);
  const summaryLines = [
    `target met: ${targetMet ? 'yes' : 'no'}`,
    `worst case: size=${worstCase.size} count=${worstCase.count} wall=${formatNumber(worstCase.wallMs)} ms`,
    fit
      ? `combined fit R^2=${formatNumber(fit.rSquared, 4)} size^2=${formatNumber(fit.coefficients.sizeSquared, 4)} count=${formatNumber(fit.coefficients.count, 4)}`
      : 'combined fit unavailable',
  ];

  if (options.output) {
    await ensureParent(options.output);
    await writeFile(options.output, JSON.stringify(report, null, 2) + '\n');
  }
  if (options.markdown) {
    await ensureParent(options.markdown);
    await writeFile(options.markdown, markdown);
  }

  process.stdout.write(summaryLines.join('\n') + '\n');

  if (options.assertTarget) {
    process.exitCode = targetMet ? 0 : 2;
  }
};

main().catch(async (error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
