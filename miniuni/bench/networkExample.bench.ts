import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeEach, bench, describe } from 'vitest';
import { Injectable, register } from '../src/injector.ts';
import { FileMap } from 'codespan-napi';
import { evaluateEntryFile } from '../src/evaluate/index.ts';
import {
  buildMeasuredNetworkBenchmarkCases,
  buildNetworkBenchmarkCases,
  buildNetworkBenchmarkMarkdown,
  buildNetworkBenchmarkReport,
  formatNetworkBenchmarkNumber,
  NETWORK_BENCHMARK_DEFAULTS,
  type MeasuredNetworkBenchmarkCase,
  validateNetworkBenchmarkOptions,
} from '../src/testing/networkBenchmark.ts';

const MAX_SIZE = NETWORK_BENCHMARK_DEFAULTS.maxSize;
const MAX_COUNT = NETWORK_BENCHMARK_DEFAULTS.maxCount;
const PROCESSING_LATENCY = 0;
const ROUTING_LATENCY = 0;
const SIZE_SAMPLES = NETWORK_BENCHMARK_DEFAULTS.sizeSamples;
const COUNT_SAMPLES = NETWORK_BENCHMARK_DEFAULTS.countSamples;
const BENCH_TIME_MS = Number(process.env.NETWORK_BENCH_TIME_MS ?? '1');
const BENCH_ITERATIONS = Number(process.env.NETWORK_BENCH_ITERATIONS ?? '1');
const TARGET_MS = Number(process.env.NETWORK_BENCH_TARGET_MS ?? '10000');
const MIN_COMBINED_R2 = Number(process.env.NETWORK_BENCH_MIN_COMBINED_R2 ?? '0.92');
const MAX_REGRESSION_RATIO = Number(
  process.env.NETWORK_BENCH_MAX_REGRESSION_RATIO ?? '1.05'
);
const ANALYSIS_OUTPUT =
  process.env.NETWORK_BENCH_ANALYSIS_JSON ??
  'test-results/bench/network-vitest-analysis.json';
const ANALYSIS_MARKDOWN =
  process.env.NETWORK_BENCH_ANALYSIS_MD ??
  'test-results/bench/network-vitest-analysis.md';
const BASELINE_OUTPUT =
  process.env.NETWORK_BENCH_BASELINE_JSON ??
  'test-results/bench/network-vitest-baseline.json';
const WRITE_BASELINE = process.env.NETWORK_BENCH_WRITE_BASELINE === '1';
const ASSERT_TARGET = process.env.NETWORK_BENCH_ASSERT_TARGET === '1';
const ASSERT_BASELINE = process.env.NETWORK_BENCH_ASSERT_BASELINE === '1';

validateNetworkBenchmarkOptions({
  benchTimeMs: BENCH_TIME_MS,
  benchIterations: BENCH_ITERATIONS,
  targetMs: TARGET_MS,
  minCombinedR2: MIN_COMBINED_R2,
  maxRegressionRatio: MAX_REGRESSION_RATIO,
});

const runQuietly = async <T>(callback: () => Promise<T>): Promise<T> => {
  const originalLog = console.log;
  const originalDir = console.dir;
  console.log = () => {};
  console.dir = () => {};

  try {
    return await callback();
  } finally {
    console.log = originalLog;
    console.dir = originalDir;
  }
};

const ensureParent = async (targetPath: string) => {
  await mkdir(path.dirname(targetPath), { recursive: true });
};

const expectedCases = buildNetworkBenchmarkCases({
  maxSize: MAX_SIZE,
  maxCount: MAX_COUNT,
  sizeSamples: SIZE_SAMPLES,
  countSamples: COUNT_SAMPLES,
});
const measuredSamplesByKey = new Map<string, number[]>();

beforeEach(() => {
  register(Injectable.FileMap, new FileMap());
  register(Injectable.ASTNodeNextId, 0);
  register(Injectable.ASTNodePrecedenceMap, new Map());
  register(Injectable.ASTNodePositionMap, new Map());
});

afterAll(async () => {
  const measuredCases = buildMeasuredNetworkBenchmarkCases(
    expectedCases,
    measuredSamplesByKey
  );

  const baselineData =
    existsSync(BASELINE_OUTPUT)
      ? JSON.parse(await readFile(BASELINE_OUTPUT, 'utf8'))
      : null;
  const baselineCases: MeasuredNetworkBenchmarkCase[] | null = Array.isArray(
    baselineData?.cases
  )
    ? (baselineData.cases as MeasuredNetworkBenchmarkCase[])
    : null;

  const report = buildNetworkBenchmarkReport({
    cases: measuredCases,
    baselineCases,
    target: {
      analysisOutput: ANALYSIS_OUTPUT,
      baselineOutput: BASELINE_OUTPUT,
      benchmarkIterations: BENCH_ITERATIONS,
      benchmarkTimeMs: BENCH_TIME_MS,
      maxRegressionRatio: MAX_REGRESSION_RATIO,
      maxCount: MAX_COUNT,
      maxSize: MAX_SIZE,
      minCombinedR2: MIN_COMBINED_R2,
      processingLatency: PROCESSING_LATENCY,
      routingLatency: ROUTING_LATENCY,
      countSamples: [...COUNT_SAMPLES],
      sizeSamples: [...SIZE_SAMPLES],
      targetMs: TARGET_MS,
    },
  });

  await ensureParent(ANALYSIS_OUTPUT);
  await writeFile(ANALYSIS_OUTPUT, JSON.stringify(report, null, 2) + '\n');

  await ensureParent(ANALYSIS_MARKDOWN);
  await writeFile(ANALYSIS_MARKDOWN, buildNetworkBenchmarkMarkdown(report));

  if (WRITE_BASELINE) {
    await ensureParent(BASELINE_OUTPUT);
    await writeFile(BASELINE_OUTPUT, JSON.stringify(report, null, 2) + '\n');
  }

  const fit = report.summary.combinedFit;
  const worstCase = report.summary.worstCase;
  const baselineComparison = report.baselineComparison;
  const summaryLines = [
    `network bench target met: ${report.summary.targetMet ? 'yes' : 'no'}`,
    `network bench worst case: size=${worstCase.size} count=${worstCase.count} wall=${formatNetworkBenchmarkNumber(worstCase.wallMs)} ms`,
    fit
      ? `network bench combined fit: R^2=${formatNetworkBenchmarkNumber(fit.rSquared, 4)} size^2=${formatNetworkBenchmarkNumber(fit.coefficients.sizeSquared, 4)} count=${formatNetworkBenchmarkNumber(fit.coefficients.count, 4)}`
      : 'network bench combined fit: unavailable',
    baselineComparison
      ? baselineComparison.medianRatio === null
        ? 'network bench baseline compare: unavailable'
        : `network bench baseline compare: median ratio=${formatNetworkBenchmarkNumber(baselineComparison.medianRatio, 4)} regressions=${baselineComparison.regressions.length}`
      : 'network bench baseline compare: unavailable',
  ];
  console.log(summaryLines.join('\n'));

  if (ASSERT_TARGET && !report.summary.targetMet) {
    throw new Error(
      `network bench target failed: worst=${formatNetworkBenchmarkNumber(worstCase.wallMs)} ms, combined R^2=${fit ? formatNetworkBenchmarkNumber(fit.rSquared, 4) : 'unavailable'}`
    );
  }
  if (
    ASSERT_BASELINE &&
    (!baselineComparison ||
      !baselineComparison.comparable ||
      baselineComparison.regressions.length > 0)
  ) {
    throw new Error('network bench baseline regression detected');
  }
});

describe('network benchmark', () => {
  for (const { size, count, sweep } of expectedCases) {
    bench(
      `Network example [${sweep} sweep] (${size} size x ${count} count)`,
      async () => {
        const startedAt = performance.now();
        await runQuietly(async () => {
          await evaluateEntryFile(
            './examples/network.unim',
            [size, count, PROCESSING_LATENCY, ROUTING_LATENCY].map(String)
          );
        });
        const elapsedMs = performance.now() - startedAt;
        const key = `${size}:${count}`;
        const samples = measuredSamplesByKey.get(key) ?? [];
        samples.push(elapsedMs);
        measuredSamplesByKey.set(key, samples);
      },
      {
        time: BENCH_TIME_MS,
        iterations: BENCH_ITERATIONS,
        warmupIterations: 0,
        warmupTime: 0,
      }
    );
  }
});
