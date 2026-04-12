export const NETWORK_BENCHMARK_DEFAULTS = {
  maxSize: 32,
  maxCount: 1000,
  sizeSamples: [2, 4, 8, 12, 16, 20, 24, 28, 32],
  countSamples: [1, 10, 25, 50, 100, 200, 400, 600, 800, 1000],
} as const;

export type NetworkBenchmarkSweep = 'size' | 'count';

export type NetworkBenchmarkCase = {
  count: number;
  size: number;
  sweep: NetworkBenchmarkSweep;
};

export type MeasuredNetworkBenchmarkCase = NetworkBenchmarkCase & {
  hz: number;
  max: number;
  min: number;
  sampleCount: number;
  wallMs: number;
};

export type LinearFit = {
  intercept: number;
  rSquared: number;
  slope: number;
};

export type CombinedFit = {
  coefficients: {
    constant: number;
    count: number;
    sizeSquared: number;
  };
  rSquared: number;
};

export type BaselineComparisonEntry = {
  baselineWallMs: number;
  count: number;
  currentWallMs: number;
  deltaMs: number;
  key: string;
  ratio: number;
  size: number;
  sweep: NetworkBenchmarkSweep;
};

export type BaselineComparison = {
  comparable: boolean;
  matchedCaseCount: number;
  medianRatio: number | null;
  missingFromBaseline: string[];
  missingFromCurrent: string[];
  regressions: BaselineComparisonEntry[];
  worstRegression: BaselineComparisonEntry | null;
};

export type NetworkBenchmarkTarget = {
  analysisOutput: string;
  baselineOutput: string;
  benchmarkIterations: number;
  benchmarkTimeMs: number;
  countSamples: number[];
  maxCount: number;
  maxRegressionRatio: number;
  maxSize: number;
  minCombinedR2: number;
  processingLatency: number;
  routingLatency: number;
  sizeSamples: number[];
  targetMs: number;
};

export type NetworkBenchmarkReport = {
  baselineComparison: BaselineComparison | null;
  cases: MeasuredNetworkBenchmarkCase[];
  generatedAt: string;
  summary: {
    combinedFit: CombinedFit | null;
    complexityProxyMet: boolean;
    countFit: LinearFit | null;
    sizeFit: LinearFit | null;
    targetMet: boolean;
    timeTargetMet: boolean;
    worstCase: MeasuredNetworkBenchmarkCase;
  };
  target: NetworkBenchmarkTarget;
};

type BuildNetworkBenchmarkCasesOptions = {
  countSamples?: readonly number[];
  maxCount?: number;
  maxSize?: number;
  sizeSamples?: readonly number[];
};

type BuildNetworkBenchmarkReportOptions = {
  baselineCases: MeasuredNetworkBenchmarkCase[] | null;
  cases: MeasuredNetworkBenchmarkCase[];
  generatedAt?: string;
  target: NetworkBenchmarkTarget;
};

type ValidateNetworkBenchmarkOptions = {
  benchIterations: number;
  benchTimeMs: number;
  maxRegressionRatio: number;
  minCombinedR2: number;
  targetMs: number;
};

const average = (values: number[]) =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

export const formatNetworkBenchmarkNumber = (value: number, digits = 2) =>
  value.toFixed(digits);

export const validateNetworkBenchmarkOptions = ({
  benchIterations,
  benchTimeMs,
  maxRegressionRatio,
  minCombinedR2,
  targetMs,
}: ValidateNetworkBenchmarkOptions) => {
  if (!Number.isFinite(benchTimeMs) || benchTimeMs <= 0) {
    throw new Error(`expected positive NETWORK_BENCH_TIME_MS, got ${benchTimeMs}`);
  }
  if (!Number.isInteger(benchIterations) || benchIterations <= 0) {
    throw new Error(
      `expected positive integer NETWORK_BENCH_ITERATIONS, got ${benchIterations}`
    );
  }
  if (!Number.isFinite(targetMs) || targetMs <= 0) {
    throw new Error(`expected positive NETWORK_BENCH_TARGET_MS, got ${targetMs}`);
  }
  if (!Number.isFinite(minCombinedR2) || minCombinedR2 < 0 || minCombinedR2 > 1) {
    throw new Error(
      `expected NETWORK_BENCH_MIN_COMBINED_R2 in [0, 1], got ${minCombinedR2}`
    );
  }
  if (!Number.isFinite(maxRegressionRatio) || maxRegressionRatio <= 0) {
    throw new Error(
      `expected positive NETWORK_BENCH_MAX_REGRESSION_RATIO, got ${maxRegressionRatio}`
    );
  }
};

export const buildNetworkBenchmarkCases = ({
  countSamples = NETWORK_BENCHMARK_DEFAULTS.countSamples,
  maxCount = NETWORK_BENCHMARK_DEFAULTS.maxCount,
  maxSize = NETWORK_BENCHMARK_DEFAULTS.maxSize,
  sizeSamples = NETWORK_BENCHMARK_DEFAULTS.sizeSamples,
}: BuildNetworkBenchmarkCasesOptions = {}): NetworkBenchmarkCase[] => {
  const byKey = new Map<string, NetworkBenchmarkCase>();

  for (const size of sizeSamples) {
    byKey.set(`${size}:${maxCount}`, {
      sweep: 'size',
      size,
      count: maxCount,
    });
  }

  for (const count of countSamples) {
    byKey.set(`${maxSize}:${count}`, {
      sweep: 'count',
      size: maxSize,
      count,
    });
  }

  return [...byKey.values()].sort((left, right) => {
    if (left.size !== right.size) return left.size - right.size;
    return left.count - right.count;
  });
};

export const buildMeasuredNetworkBenchmarkCases = (
  expectedCases: NetworkBenchmarkCase[],
  measuredSamplesByKey: ReadonlyMap<string, number[]>
): MeasuredNetworkBenchmarkCase[] =>
  expectedCases.map((testCase) => {
    const key = `${testCase.size}:${testCase.count}`;
    const samples = measuredSamplesByKey.get(key);
    if (!samples || samples.length === 0) {
      throw new Error(`missing measured samples for size=${testCase.size} count=${testCase.count}`);
    }

    const sortedSamples = [...samples].sort((left, right) => left - right);
    const wallMs = average(sortedSamples);
    return {
      ...testCase,
      wallMs,
      hz: 1000 / wallMs,
      sampleCount: sortedSamples.length,
      min: sortedSamples[0],
      max: sortedSamples[sortedSamples.length - 1],
    };
  });

const computeRSquared = (actual: number[], predicted: number[]) => {
  const mean = actual.reduce((sum, value) => sum + value, 0) / actual.length;
  const total = actual.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  if (total === 0) return 1;
  const residual = actual.reduce(
    (sum, value, index) => sum + (value - predicted[index]) ** 2,
    0
  );
  return 1 - residual / total;
};

const linearFit = (
  points: MeasuredNetworkBenchmarkCase[],
  xSelector: (point: MeasuredNetworkBenchmarkCase) => number,
  ySelector: (point: MeasuredNetworkBenchmarkCase) => number
): LinearFit | null => {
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

const solve3x3 = (matrix: number[][], vector: number[]) => {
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

const combinedFit = (
  points: MeasuredNetworkBenchmarkCase[]
): CombinedFit | null => {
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

const compareWithBaseline = (
  cases: MeasuredNetworkBenchmarkCase[],
  baselineCases: MeasuredNetworkBenchmarkCase[] | null,
  maxRegressionRatio: number
): BaselineComparison | null => {
  if (!baselineCases) return null;

  const currentByKey = new Map(
    cases.map((testCase) => [`${testCase.size}:${testCase.count}`, testCase])
  );
  const baselineByKey = new Map(
    baselineCases.map((testCase) => [`${testCase.size}:${testCase.count}`, testCase])
  );

  const missingFromBaseline: string[] = [];
  const missingFromCurrent: string[] = [];
  const comparedCases: BaselineComparisonEntry[] = [];

  for (const [key, current] of currentByKey) {
    const baseline = baselineByKey.get(key);
    if (!baseline) {
      missingFromBaseline.push(key);
      continue;
    }

    const ratio = current.wallMs / baseline.wallMs;
    comparedCases.push({
      key,
      sweep: current.sweep,
      size: current.size,
      count: current.count,
      currentWallMs: current.wallMs,
      baselineWallMs: baseline.wallMs,
      deltaMs: current.wallMs - baseline.wallMs,
      ratio,
    });
  }

  for (const key of baselineByKey.keys()) {
    if (!currentByKey.has(key)) {
      missingFromCurrent.push(key);
    }
  }

  if (comparedCases.length === 0) {
    return {
      matchedCaseCount: 0,
      missingFromBaseline,
      missingFromCurrent,
      regressions: [],
      medianRatio: null,
      worstRegression: null,
      comparable: false,
    };
  }

  const sortedRatios = comparedCases
    .map((entry) => entry.ratio)
    .sort((left, right) => left - right);
  const middle = Math.floor(sortedRatios.length / 2);
  const medianRatio =
    sortedRatios.length % 2 === 0
      ? (sortedRatios[middle - 1] + sortedRatios[middle]) / 2
      : sortedRatios[middle];
  const regressions = comparedCases
    .filter((entry) => entry.ratio > maxRegressionRatio)
    .sort((left, right) => right.ratio - left.ratio);

  return {
    matchedCaseCount: comparedCases.length,
    missingFromBaseline,
    missingFromCurrent,
    regressions,
    medianRatio,
    worstRegression: regressions[0] ?? null,
    comparable:
      missingFromBaseline.length === 0 && missingFromCurrent.length === 0,
  };
};

export const buildNetworkBenchmarkReport = ({
  baselineCases,
  cases,
  generatedAt = new Date().toISOString(),
  target,
}: BuildNetworkBenchmarkReportOptions): NetworkBenchmarkReport => {
  const sizeSweep = cases.filter((testCase) => testCase.sweep === 'size');
  const countSweep = cases.filter((testCase) => testCase.sweep === 'count');
  const worstCase = cases.reduce((worst, current) =>
    current.wallMs > worst.wallMs ? current : worst
  );
  const sizeFit = linearFit(sizeSweep, (point) => point.size ** 2, (point) => point.wallMs);
  const countFit = linearFit(countSweep, (point) => point.count, (point) => point.wallMs);
  const fit = combinedFit(cases);
  const timeTargetMet = worstCase.wallMs <= target.targetMs;
  const complexityProxyMet =
    fit !== null &&
    fit.rSquared >= target.minCombinedR2 &&
    fit.coefficients.sizeSquared >= 0 &&
    fit.coefficients.count >= 0;

  return {
    generatedAt,
    target,
    summary: {
      targetMet: timeTargetMet && complexityProxyMet,
      timeTargetMet,
      complexityProxyMet,
      worstCase,
      combinedFit: fit,
      sizeFit,
      countFit,
    },
    baselineComparison: compareWithBaseline(
      cases,
      baselineCases,
      target.maxRegressionRatio
    ),
    cases,
  };
};

export const buildNetworkBenchmarkMarkdown = (
  report: NetworkBenchmarkReport
) => {
  const lines = [
    '# Network Vitest Benchmark Analysis',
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
    `- worst case: size=${report.summary.worstCase.size}, count=${report.summary.worstCase.count}, wall=${formatNetworkBenchmarkNumber(report.summary.worstCase.wallMs)} ms`,
  ];

  if (report.summary.combinedFit) {
    lines.push(
      `- combined fit: wall ~= ${formatNetworkBenchmarkNumber(report.summary.combinedFit.coefficients.sizeSquared, 4)} * size^2 + ${formatNetworkBenchmarkNumber(report.summary.combinedFit.coefficients.count, 4)} * count + ${formatNetworkBenchmarkNumber(report.summary.combinedFit.coefficients.constant, 2)} (R^2=${formatNetworkBenchmarkNumber(report.summary.combinedFit.rSquared, 4)})`
    );
  } else {
    lines.push('- combined fit: unavailable');
  }

  if (report.summary.sizeFit) {
    lines.push(
      `- size sweep fit: wall ~= ${formatNetworkBenchmarkNumber(report.summary.sizeFit.slope, 4)} * size^2 + ${formatNetworkBenchmarkNumber(report.summary.sizeFit.intercept, 2)} (R^2=${formatNetworkBenchmarkNumber(report.summary.sizeFit.rSquared, 4)})`
    );
  }

  if (report.summary.countFit) {
    lines.push(
      `- count sweep fit: wall ~= ${formatNetworkBenchmarkNumber(report.summary.countFit.slope, 4)} * count + ${formatNetworkBenchmarkNumber(report.summary.countFit.intercept, 2)} (R^2=${formatNetworkBenchmarkNumber(report.summary.countFit.rSquared, 4)})`
    );
  }

  lines.push('', '## Baseline');

  if (!report.baselineComparison) {
    lines.push('', '- baseline: none');
  } else {
    lines.push(
      '',
      `- baseline comparable: ${report.baselineComparison.comparable ? 'yes' : 'no'}`,
      `- matched cases: ${report.baselineComparison.matchedCaseCount}`,
      `- median ratio current/baseline: ${
        report.baselineComparison.medianRatio === null
          ? 'unavailable'
          : formatNetworkBenchmarkNumber(report.baselineComparison.medianRatio, 4)
      }`,
      `- regressions above ratio ${formatNetworkBenchmarkNumber(report.target.maxRegressionRatio, 4)}: ${report.baselineComparison.regressions.length}`
    );

    if (report.baselineComparison.worstRegression) {
      const worst = report.baselineComparison.worstRegression;
      lines.push(
        `- worst regression: size=${worst.size}, count=${worst.count}, delta=${formatNetworkBenchmarkNumber(worst.deltaMs)} ms, ratio=${formatNetworkBenchmarkNumber(worst.ratio, 4)}`
      );
    }
    if (report.baselineComparison.missingFromBaseline.length > 0) {
      lines.push(
        `- cases missing from baseline: ${report.baselineComparison.missingFromBaseline.join(', ')}`
      );
    }
    if (report.baselineComparison.missingFromCurrent.length > 0) {
      lines.push(
        `- cases missing from current run: ${report.baselineComparison.missingFromCurrent.join(', ')}`
      );
    }
  }

  lines.push('', '## Samples', '', '| sweep | size | count | wall ms | hz | samples |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');

  for (const testCase of report.cases) {
    lines.push(
      `| ${testCase.sweep} | ${testCase.size} | ${testCase.count} | ${formatNetworkBenchmarkNumber(testCase.wallMs)} | ${formatNetworkBenchmarkNumber(testCase.hz, 4)} | ${testCase.sampleCount} |`
    );
  }

  return `${lines.join('\n')}\n`;
};
