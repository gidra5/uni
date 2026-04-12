import { beforeEach, describe, expect, it } from 'vitest';
import { FileMap } from 'codespan-napi';
import { addFile } from '../src/files.ts';
import { parseScript } from '../src/parser.ts';
import { parseTokens } from '../src/tokens.ts';
import { validate } from '../src/validate.ts';
import { lower } from '../src/evaluate/lower.ts';
import {
  compileScript,
  newCompileContext,
  newContext,
} from '../src/evaluate/index.ts';
import { Injectable, register } from '../src/injector.ts';
import { assert } from '../src/utils.ts';
import { type Tree, type NodeType } from '../src/ast.ts';
import { type EvalValue } from '../src/values.ts';
import { atom } from '../src/values.ts';
import { it as itProp, fc } from '../src/testing/fastCheck.ts';
import {
  inferEffects,
  type EffectSet,
  type EffectSummary,
} from '../src/analysis/effects.ts';
import { resolveSymbols } from '../src/analysis/symbols.ts';
import {
  createRuntimeEffectTrace,
  summarizeRuntimeEffectTrace,
} from '../src/analysis/runtimeEffects.ts';

const ROOT_DIR = '/effect_analysis_tests';

const resetCompilerState = () => {
  register(Injectable.FileMap, new FileMap());
  register(Injectable.RootDir, ROOT_DIR);
  register(Injectable.ASTNodeNextId, 0);
  register(Injectable.ASTNodePrecedenceMap, new Map());
  register(Injectable.ASTNodePositionMap, new Map());
};

const lowerScript = (input: string) => {
  resetCompilerState();
  const file = `${ROOT_DIR}/index.uni`;
  const fileId = addFile(file, input);
  const tokens = parseTokens(input);
  const ast = parseScript(tokens);
  const [errors, validated] = validate(ast, fileId);
  assert(errors.length === 0, errors[0] ?? 'expected valid script');
  return {
    file,
    fileId,
    lowered: lower(validated),
  };
};

const analyzeScript = (input: string) => {
  const { lowered } = lowerScript(input);
  const symbols = resolveSymbols(lowered);
  const analysis = inferEffects(lowered, symbols);
  return { lowered, analysis, symbols };
};

const evaluateWithTrace = async (input: string) => {
  const { lowered, file, fileId } = lowerScript(input);
  const trace = createRuntimeEffectTrace();
  const compileContext = newCompileContext(fileId, file);
  const evalContext = newContext();
  evalContext.effectTrace = trace;
  const compiled = compileScript(lowered, compileContext);
  const value = await compiled(evalContext);
  return {
    lowered,
    trace,
    traceSummary: summarizeRuntimeEffectTrace(trace),
    value,
  };
};

const effectValueToString = (value: EvalValue) => {
  if (typeof value === 'symbol') return value.description ?? String(value);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(effectValueToString).join(',')}]`;
  if (value instanceof Map) return `record(${value.size})`;
  return typeof value;
};

const effectSetToStrings = (set: EffectSet) =>
  new Set(set.values.map(effectValueToString));

const expectHasEffects = (set: EffectSet, ...expected: string[]) => {
  const actual = effectSetToStrings(set);
  for (const effect of expected) {
    expect(actual.has(effect)).toBe(true);
  }
};

const getSummary = (analysis: { summaries: Map<string, EffectSummary> }, node: Tree) => {
  const summary = analysis.summaries.get(node.id);
  assert(summary, `missing effect summary for node ${node.id}`);
  return summary;
};

const findFirstNode = (root: Tree, type: NodeType | string): Tree => {
  if (root.type === type) return root;
  for (const child of root.children) {
    const found = findFirstNodeOrNull(child, type);
    if (found) return found;
  }
  throw new Error(`missing node of type ${type}`);
};

const findFirstNodeOrNull = (root: Tree, type: NodeType | string): Tree | null => {
  if (root.type === type) return root;
  for (const child of root.children) {
    const found = findFirstNodeOrNull(child, type);
    if (found) return found;
  }
  return null;
};

const assertRuntimeSubset = (
  analysis: { summaries: Map<string, EffectSummary> },
  runtime: Map<string, EffectSummary>
) => {
  for (const [nodeId, observed] of runtime) {
    const inferred = analysis.summaries.get(nodeId);
    if (!inferred) continue;

    const observedKinds: Array<keyof EffectSummary> = [
      'emitted',
      'handled',
      'escaping',
      'blocked',
    ];

    for (const kind of observedKinds) {
      if (inferred[kind].unknown) continue;
      const inferredSet = effectSetToStrings(inferred[kind]);
      const observedSet = effectSetToStrings(observed[kind]);
      for (const effect of observedSet) {
        assert(
          inferredSet.has(effect),
          `missing inferred ${kind} effect ${effect} for node ${nodeId}`
        );
      }
    }
  }
};

const effectNameArbitrary = fc.constantFrom('a', 'b', 'c');

type Alias = {
  effect: string;
  name: string;
};

const directEmitSource = (effect: string) => `handle ($${effect}) ()`;
const aliasCallSource = (alias: Alias) => `${alias.name} ()`;

const effectProgramArbitrary = fc.memo<[Alias[]], string>((depth) => {
  return (aliases: Alias[]) => {
    const directEmitArb = effectNameArbitrary.map(directEmitSource);
    const aliasEmitArb =
      aliases.length === 0
        ? directEmitArb
        : fc.constantFrom(...aliases).map(aliasCallSource);

    if (depth <= 1) {
      return fc.oneof(fc.constant('0'), directEmitArb, aliasEmitArb);
    }

    return fc.oneof(
      fc.constant('0'),
      directEmitArb,
      aliasEmitArb,
      fc
        .tuple(effectNameArbitrary, effectProgramArbitrary(depth - 1)(aliases))
        .map(([effect, body]) => `inject record { ${effect}: 1 } { ${body} }`),
      fc
        .tuple(effectNameArbitrary, effectProgramArbitrary(depth - 1)(aliases))
        .map(([effect, body]) => `mask $${effect} { ${body} }`),
      fc
        .tuple(
          effectProgramArbitrary(depth - 1)(aliases),
          effectProgramArbitrary(depth - 1)(aliases)
        )
        .map(([left, right]) => `{ ${left}; ${right} }`),
      fc
        .tuple(effectNameArbitrary, fc.integer({ min: 0, max: 999 }))
        .chain(([effect, suffix]) => {
          const alias = { effect, name: `h_${depth}_${suffix}` };
          return effectProgramArbitrary(depth - 1)([alias, ...aliases]).map(
            (body) => `${alias.name} := $${effect} |> handle; ${body}`
          );
        })
    );
  };
});

beforeEach(() => {
  resetCompilerState();
});

describe('effect inference', () => {
  it('infers inject and direct handle emission', () => {
    const { lowered, analysis } = analyzeScript(`
      inject record { a: 1 } {
        handle ($a) ()
      }
    `);
    const root = getSummary(analysis, lowered);
    const injectNode = findFirstNode(lowered, 'inject');
    const injectSummary = getSummary(analysis, injectNode);

    expectHasEffects(root.emitted, 'a');
    expectHasEffects(injectSummary.handled, 'a');
    expect(effectSetToStrings(injectSummary.escaping).size).toBe(0);
  });

  it('infers mask re-exposes handled effects', () => {
    const { lowered, analysis } = analyzeScript(`
      inject record { a: 1 } {
        mask $a {
          handle ($a) ()
        }
      }
    `);
    const root = getSummary(analysis, lowered);
    const maskNode = findFirstNode(lowered, 'mask');
    const maskSummary = getSummary(analysis, maskNode);

    expectHasEffects(root.escaping, 'a');
    expectHasEffects(maskSummary.escaping, 'a');
  });

  it('infers without blocks escaped effects before outer handlers see them', () => {
    const { lowered, analysis } = analyzeScript(`
      inject record { a: 1 } {
        without $a {
          handle ($a) ()
        }
      }
    `);
    const withoutNode = findFirstNode(lowered, 'without');
    const withoutSummary = getSummary(analysis, withoutNode);

    expectHasEffects(withoutSummary.blocked, 'a');
    expect(effectSetToStrings(withoutSummary.escaping).size).toBe(0);
  });

  it('uses resolved handle aliases instead of local textual guessing', () => {
    const { lowered, analysis } = analyzeScript(`
      decide := $decide |> handle
      decide ()
    `);
    const root = getSummary(analysis, lowered);

    expectHasEffects(root.emitted, 'decide');
  });

  it('uses resolved injected handler aliases', () => {
    const { lowered, analysis } = analyzeScript(`
      decide := $decide |> handle
      _handler := decide: handler fn (callback, value) { callback(value) }
      inject _handler {
        decide ()
      }
    `);
    const root = getSummary(analysis, lowered);

    expectHasEffects(root.handled, 'decide');
    expect(effectSetToStrings(root.escaping).size).toBe(0);
  });

  it('accounts for implicit break and continue handlers on lowered block nodes', () => {
    const { lowered, analysis } = analyzeScript(`
      loop {
        break()
      }
    `);
    const blockNode = findFirstNode(lowered, 'block');
    const blockSummary = getSummary(analysis, blockNode);

    expectHasEffects(blockSummary.handled, 'break', 'continue');
  });
});

describe('effect inference soundness', () => {
  itProp.prop([effectProgramArbitrary(3)([])], { numRuns: 64 })(
    'runtime-observed effects stay within inferred sets for every executed node',
    async (input) => {
      const { lowered } = lowerScript(input);
      const symbols = resolveSymbols(lowered);
      const analysis = inferEffects(lowered, symbols);
      const compileContext = newCompileContext(0, `${ROOT_DIR}/property.uni`);
      const evalContext = newContext();
      const trace = createRuntimeEffectTrace();
      evalContext.effectTrace = trace;
      const compiled = compileScript(lowered, compileContext);
      await compiled(evalContext);
      assertRuntimeSubset(analysis, summarizeRuntimeEffectTrace(trace));
    }
  );

  it('soundness harness records direct emitted effect at runtime', async () => {
    const { lowered, traceSummary } = await evaluateWithTrace(`
      handle ($a) ()
    `);
    const rootSummary = traceSummary.get(lowered.id);
    assert(rootSummary, 'missing runtime root summary');

    expectHasEffects(rootSummary.emitted, 'a');
  });

  it('direct handle runtime trace stays within inferred sets', async () => {
    const input = `handle ($a) ()`;
    const { lowered } = lowerScript(input);
    const symbols = resolveSymbols(lowered);
    const analysis = inferEffects(lowered, symbols);
    const compileContext = newCompileContext(0, `${ROOT_DIR}/direct.uni`);
    const evalContext = newContext();
    const trace = createRuntimeEffectTrace();
    evalContext.effectTrace = trace;
    const compiled = compileScript(lowered, compileContext);
    await compiled(evalContext);
    assertRuntimeSubset(analysis, summarizeRuntimeEffectTrace(trace));
  });

  it('alias emission before later inject stays within inferred sets', async () => {
    const input = `{ h := $a |> handle; h (); inject record { a: 1 } { handle ($a) () } }`;
    const { lowered, fileId, file } = lowerScript(input);
    const symbols = resolveSymbols(lowered);
    const analysis = inferEffects(lowered, symbols);
    const compileContext = newCompileContext(fileId, file);
    const evalContext = newContext();
    const trace = createRuntimeEffectTrace();
    evalContext.effectTrace = trace;
    const compiled = compileScript(lowered, compileContext);
    await compiled(evalContext);
    assertRuntimeSubset(analysis, summarizeRuntimeEffectTrace(trace));
  });
});
