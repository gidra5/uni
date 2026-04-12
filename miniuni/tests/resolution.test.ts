import { beforeEach, describe, expect, it } from 'vitest';
import { FileMap } from 'codespan-napi';
import {
  application,
  block,
  fn,
  implicitPlaceholder,
  name,
  NodeType,
  node,
  number,
  script,
  sequence,
  type Tree,
  tuple,
} from '../src/ast.ts';
import { addFile } from '../src/files.ts';
import { Injectable, register } from '../src/injector.ts';
import { getPosition, parseScript } from '../src/parser.ts';
import { parseTokens } from '../src/tokens.ts';
import { validate } from '../src/validate.ts';
import { lower } from '../src/evaluate/lower.ts';
import {
  getBindingForReference,
  resolveSymbols,
  type SymbolResolution,
} from '../src/analysis/symbols.ts';
import { inferEffects, type EffectSummary } from '../src/analysis/effects.ts';
import { it as itProp, fc } from '../src/testing/fastCheck.ts';
import { assert } from '../src/utils.ts';

const ROOT_DIR = '/resolution_tests';
const POS = { start: 0, end: 0 };
const BINDER_NAMES = ['a', 'b', 'c'] as const;

type BinderSpec = {
  id: string;
  name: string;
  mutable: boolean;
};

type RefSpec = {
  id: string;
  name: string;
  target: string | null;
};

type ExprSpec =
  | {
      kind: 'literal';
    }
  | {
      kind: 'ref';
      ref: RefSpec;
    }
  | {
      kind: 'declare';
      binder: BinderSpec;
      value: ExprSpec;
    }
  | {
      kind: 'sequence';
      children: ExprSpec[];
    }
  | {
      kind: 'block';
      body: ExprSpec;
    }
  | {
      kind: 'fn';
      param: BinderSpec;
      body: ExprSpec;
    }
  | {
      kind: 'call';
      callee: ExprSpec;
      arg: ExprSpec;
    };

type BuiltSpec = {
  ast: Tree;
  declNodeIdToBinderId: Map<string, string>;
  refIdToNode: Map<string, Tree>;
};

type TapeReader = {
  next: (mod: number) => number;
};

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
  return lower(validated);
};

const parseAndResolve = (input: string) => {
  const lowered = lowerScript(input);
  const resolution = resolveSymbols(lowered);
  return { lowered, resolution };
};

const collectNodes = (
  root: Tree,
  predicate: (node: Tree) => boolean,
  results: Tree[] = []
): Tree[] => {
  if (predicate(root)) results.push(root);
  for (const child of root.children) {
    collectNodes(child, predicate, results);
  }
  return results;
};

const nameValue = (node: Tree) =>
  node.type === NodeType.NAME ? node.data.value : undefined;

const makeTapeReader = (tape: number[]): TapeReader => {
  let index = 0;
  return {
    next: (mod) => {
      assert(mod > 0, 'expected positive modulus');
      const value = tape[index++] ?? index;
      return Math.abs(value) % mod;
    },
  };
};

const buildResolverSpec = (
  tape: number[],
  { allowUnresolved }: { allowUnresolved: boolean }
): ExprSpec => {
  const reader = makeTapeReader(tape);
  let binderCounter = 0;
  let refCounter = 0;

  const visibleBindersAfter = (
    env: BinderSpec[],
    expr: ExprSpec
  ): BinderSpec[] => {
    switch (expr.kind) {
      case 'literal':
      case 'ref':
        return env;
      case 'declare':
        return [...env, expr.binder];
      case 'sequence': {
        let currentEnv = env;
        for (const child of expr.children) {
          currentEnv = visibleBindersAfter(currentEnv, child);
        }
        return currentEnv;
      }
      case 'block':
      case 'fn':
        return env;
      case 'call':
        return visibleBindersAfter(
          visibleBindersAfter(env, expr.callee),
          expr.arg
        );
    }
  };

  const makeBinder = (): BinderSpec => ({
    id: `binder_${binderCounter++}`,
    name: BINDER_NAMES[reader.next(BINDER_NAMES.length)]!,
    mutable: reader.next(2) === 1,
  });

  const makeResolvedRef = (env: BinderSpec[]): ExprSpec => {
    assert(env.length > 0, 'expected non-empty environment');
    const chosen = env[reader.next(env.length)]!;
    const target = [...env]
      .reverse()
      .find((candidate) => candidate.name === chosen.name);
    assert(target, 'expected nearest binder');
    return {
      kind: 'ref',
      ref: {
        id: `ref_${refCounter++}`,
        name: target.name,
        target: target.id,
      },
    };
  };

  const makeUnresolvedRef = (): ExprSpec => ({
    kind: 'ref',
    ref: {
      id: `ref_${refCounter++}`,
      name: `unresolved_${reader.next(8)}`,
      target: null,
    },
  });

  const buildExpr = (depth: number, env: BinderSpec[]): ExprSpec => {
    if (depth <= 0) {
      const leafChoices =
        env.length > 0 ? ['literal', 'resolvedRef'] : ['literal'];
      if (allowUnresolved) leafChoices.push('unresolvedRef');
      const choice = leafChoices[reader.next(leafChoices.length)]!;
      if (choice === 'resolvedRef') return makeResolvedRef(env);
      if (choice === 'unresolvedRef') return makeUnresolvedRef();
      return { kind: 'literal' };
    }

    const choices = ['literal', 'declare', 'sequence', 'block', 'fn', 'call'];
    if (env.length > 0) choices.push('resolvedRef');
    if (allowUnresolved) choices.push('unresolvedRef');

    switch (choices[reader.next(choices.length)]!) {
      case 'resolvedRef':
        return makeResolvedRef(env);
      case 'unresolvedRef':
        return makeUnresolvedRef();
      case 'declare':
        return {
          kind: 'declare',
          binder: makeBinder(),
          value: buildExpr(depth - 1, env),
        };
      case 'sequence': {
        const childCount = 2 + reader.next(3);
        const children: ExprSpec[] = [];
        let currentEnv = env;
        for (let i = 0; i < childCount; i++) {
          const child = buildExpr(depth - 1, currentEnv);
          children.push(child);
          currentEnv = visibleBindersAfter(currentEnv, child);
        }
        return { kind: 'sequence', children };
      }
      case 'block':
        return {
          kind: 'block',
          body: buildExpr(depth - 1, env),
        };
      case 'fn': {
        const param = makeBinder();
        return {
          kind: 'fn',
          param,
          body: buildExpr(depth - 1, [...env, param]),
        };
      }
      case 'call':
        const callee = buildExpr(depth - 1, env);
        return {
          kind: 'call',
          callee,
          arg: buildExpr(depth - 1, visibleBindersAfter(env, callee)),
        };
      default:
        return { kind: 'literal' };
    }
  };

  return {
    kind: 'sequence',
    children: [
      {
        kind: 'declare',
        binder: makeBinder(),
        value: { kind: 'literal' },
      },
      buildExpr(3 + reader.next(3), []),
    ],
  };
};

const buildAstFromSpec = (expr: ExprSpec): BuiltSpec => {
  resetCompilerState();
  const declNodeIdToBinderId = new Map<string, string>();
  const refIdToNode = new Map<string, Tree>();

  const buildPattern = (binder: BinderSpec) => {
    const binderNode = name(binder.name, POS);
    declNodeIdToBinderId.set(binderNode.id, binder.id);
    if (!binder.mutable) return binderNode;
    return node(NodeType.MUTABLE, {
      children: [binderNode],
      position: POS,
    });
  };

  const build = (current: ExprSpec): Tree => {
    switch (current.kind) {
      case 'literal':
        return number(0, POS);
      case 'ref': {
        const refNode = name(current.ref.name, POS);
        refIdToNode.set(current.ref.id, refNode);
        return refNode;
      }
      case 'declare':
        return node(NodeType.DECLARE, {
          children: [buildPattern(current.binder), build(current.value)],
          position: POS,
        });
      case 'sequence':
        return sequence(current.children.map(build));
      case 'block':
        return block(build(current.body), POS);
      case 'fn':
        return fn(buildPattern(current.param), build(current.body), {
          position: POS,
          isTopFunction: false,
        });
      case 'call':
        return application(build(current.callee), build(current.arg));
    }
  };

  return {
    ast: script(build(expr)),
    declNodeIdToBinderId,
    refIdToNode,
  };
};

const walkOracleResolution = (
  expr: ExprSpec,
  env: BinderSpec[],
  out: Map<string, string | null>
): BinderSpec[] => {
  switch (expr.kind) {
    case 'literal':
      return env;
    case 'ref': {
      const binding =
        [...env].reverse().find((candidate) => candidate.name === expr.ref.name) ??
        null;
      out.set(expr.ref.id, binding?.id ?? null);
      return env;
    }
    case 'declare':
      walkOracleResolution(expr.value, env, out);
      return [...env, expr.binder];
    case 'sequence': {
      let currentEnv = env;
      for (const child of expr.children) {
        currentEnv = walkOracleResolution(child, currentEnv, out);
      }
      return currentEnv;
    }
    case 'block':
      walkOracleResolution(expr.body, [...env], out);
      return env;
    case 'fn':
      walkOracleResolution(expr.body, [...env, expr.param], out);
      return env;
    case 'call': {
      const envAfterCallee = walkOracleResolution(expr.callee, env, out);
      return walkOracleResolution(expr.arg, envAfterCallee, out);
    }
  }
};

const computeOracleResolution = (
  expr: ExprSpec,
  env: BinderSpec[] = [],
  out: Map<string, string | null> = new Map()
) => {
  walkOracleResolution(expr, env, out);
  return out;
};

const renameBinderInSpec = (
  expr: ExprSpec,
  binderId: string,
  refIds: Set<string>,
  freshName: string
): ExprSpec => {
  switch (expr.kind) {
    case 'literal':
      return expr;
    case 'ref':
      return refIds.has(expr.ref.id)
        ? {
            kind: 'ref',
            ref: { ...expr.ref, name: freshName },
          }
        : expr;
    case 'declare':
      return {
        kind: 'declare',
        binder:
          expr.binder.id === binderId
            ? { ...expr.binder, name: freshName }
            : expr.binder,
        value: renameBinderInSpec(expr.value, binderId, refIds, freshName),
      };
    case 'sequence':
      return {
        kind: 'sequence',
        children: expr.children.map((child) =>
          renameBinderInSpec(child, binderId, refIds, freshName)
        ),
      };
    case 'block':
      return {
        kind: 'block',
        body: renameBinderInSpec(expr.body, binderId, refIds, freshName),
      };
    case 'fn':
      return {
        kind: 'fn',
        param:
          expr.param.id === binderId
            ? { ...expr.param, name: freshName }
            : expr.param,
        body: renameBinderInSpec(expr.body, binderId, refIds, freshName),
      };
    case 'call':
      return {
        kind: 'call',
        callee: renameBinderInSpec(expr.callee, binderId, refIds, freshName),
        arg: renameBinderInSpec(expr.arg, binderId, refIds, freshName),
      };
  }
};

const actualResolutionForSpec = (expr: ExprSpec) => {
  const built = buildAstFromSpec(expr);
  const resolution = resolveSymbols(built.ast);
  const actual = new Map<string, string | null>();

  for (const [refId, refNode] of built.refIdToNode) {
    const binding = getBindingForReference(resolution, refNode);
    actual.set(
      refId,
      binding === null ? null : (built.declNodeIdToBinderId.get(binding.id) ?? null)
    );
  }

  return actual;
};

const compareResolutionMaps = (
  actual: Map<string, string | null>,
  expected: Map<string, string | null>
) => {
  expect([...actual.entries()].sort()).toEqual([...expected.entries()].sort());
};

const effectSummaryShape = (summary: EffectSummary) => {
  const normalize = (effects: { values: unknown[]; unknown: boolean }) => ({
    unknown: effects.unknown,
    values: effects.values
      .map((value) =>
        typeof value === 'symbol' ? (value.description ?? String(value)) : String(value)
      )
      .sort(),
  });

  return {
    emitted: normalize(summary.emitted),
    handled: normalize(summary.handled),
    escaping: normalize(summary.escaping),
    blocked: normalize(summary.blocked),
  };
};

const analyzeEffectsFromSource = (input: string) => {
  const lowered = lowerScript(input);
  const resolution = resolveSymbols(lowered);
  const analysis = inferEffects(lowered, resolution);
  return { lowered, analysis };
};

beforeEach(() => {
  resetCompilerState();
});

describe('symbol resolution', () => {
  it('keeps bindings from generic child expressions visible in later siblings', () => {
    const binder = name('x', POS);
    const laterRef = name('x', POS);
    const ast = script(
      sequence([
        node(NodeType.ADD, {
          children: [
            node(NodeType.DECLARE, {
              children: [binder, number(1, POS)],
              position: POS,
            }),
            number(2, POS),
          ],
          position: POS,
        }),
        laterRef,
      ])
    );

    const resolution = resolveSymbols(ast);
    expect(getBindingForReference(resolution, laterRef)?.id).toBe(binder.id);
  });

  it('resolves references inside pattern defaults and pin expressions', () => {
    const outer = name('outer', POS);
    const patternBinder = name('a', POS);
    const defaultRef = name('a', POS);
    const pinRef = name('outer', POS);
    const ast = script(
      sequence([
        node(NodeType.DECLARE, {
          children: [outer, number(1, POS)],
          position: POS,
        }),
        node(NodeType.IS, {
          children: [
            number(0, POS),
            tuple([
              patternBinder,
              node(NodeType.ASSIGN, {
                children: [
                  name('b', POS),
                  node(NodeType.ADD, {
                    children: [defaultRef, number(1, POS)],
                    position: POS,
                  }),
                ],
                position: POS,
              }),
              node(NodeType.PIN, {
                children: [pinRef],
                position: POS,
              }),
            ]),
          ],
          position: POS,
        }),
      ])
    );

    const resolution = resolveSymbols(ast);
    expect(resolution.bindings.get(patternBinder.id)?.id).toBe(patternBinder.id);
    expect(getBindingForReference(resolution, defaultRef)?.id).toBe(
      patternBinder.id
    );
    expect(getBindingForReference(resolution, pinRef)?.id).toBe(outer.id);
  });

  it('reuses first strict pattern name instead of rebinding it', () => {
    const first = name('a', POS);
    const second = name('a', POS);
    const ast = script(
      node(NodeType.IS, {
        children: [tuple([number(1, POS), number(1, POS)]), tuple([first, second])],
        position: POS,
      })
    );

    const resolution = resolveSymbols(ast);
    expect(resolution.bindings.get(first.id)?.id).toBe(first.id);
    expect(resolution.bindings.has(second.id)).toBe(false);
    expect(getBindingForReference(resolution, second)?.id).toBe(first.id);
  });

  it('marks like bindings as maybe and strict inner bindings as definite', () => {
    const maybeBinder = name('a', POS);
    const definiteBinder = name('b', POS);
    const ast = script(
      node(NodeType.DECLARE, {
        children: [
          node(NodeType.LIKE, {
            children: [
              tuple([
                maybeBinder,
                node(NodeType.STRICT, {
                  children: [definiteBinder],
                  position: POS,
                }),
              ]),
            ],
            position: POS,
          }),
          tuple([number(1, POS), number(2, POS)]),
        ],
        position: POS,
      })
    );

    const resolution = resolveSymbols(ast);
    expect(resolution.bindings.get(maybeBinder.id)?.maybe).toBe(true);
    expect(resolution.bindings.get(definiteBinder.id)?.maybe).toBe(false);
  });

  it('threads is-pattern bindings into matching if branches', () => {
    const aBinder = name('a', POS);
    const aRef = name('a', POS);
    const bBinder = name('b', POS);
    const bRef = name('b', POS);
    const ast = script(
      sequence([
        node(NodeType.IF_ELSE, {
          children: [
            node(NodeType.IS, {
              children: [number(1, POS), aBinder],
              position: POS,
            }),
            node(NodeType.ADD, {
              children: [aRef, number(1, POS)],
              position: POS,
            }),
            number(0, POS),
          ],
          position: POS,
        }),
        node(NodeType.IF_ELSE, {
          children: [
            node(NodeType.IS, {
              children: [
                number(1, POS),
                node(NodeType.NOT, {
                  children: [bBinder],
                  position: POS,
                }),
              ],
              position: POS,
            }),
            number(0, POS),
            node(NodeType.ADD, {
              children: [bRef, number(1, POS)],
              position: POS,
            }),
          ],
          position: POS,
        }),
      ])
    );

    const resolution = resolveSymbols(ast);
    expect(getBindingForReference(resolution, aRef)?.id).toBe(aBinder.id);
    expect(getBindingForReference(resolution, bRef)?.id).toBe(bBinder.id);
  });

  it('does not bind not-pattern names in successful match bodies', () => {
    const patternBinder = name('a', POS);
    const bodyRef = name('a', POS);
    const ast = script(
      node(NodeType.MATCH, {
        children: [
          number(0, POS),
          node(NodeType.MATCH_CASE, {
            children: [
              node(NodeType.NOT, {
                children: [patternBinder],
                position: POS,
              }),
              bodyRef,
            ],
            position: POS,
          }),
        ],
        position: POS,
      })
    );

    const resolution = resolveSymbols(ast);
    expect(getBindingForReference(resolution, bodyRef)).toBeNull();
  });

  it('does not expose earlier pattern bindings to index pattern expressions', () => {
    const listBinder = name('list', POS);
    const listRef = name('list', POS);
    const patternBinder = name('a', POS);
    const indexRef = name('a', POS);
    const ast = script(
      sequence([
        node(NodeType.DECLARE, {
          children: [listBinder, number(0, POS)],
          position: POS,
        }),
        node(NodeType.IS, {
          children: [
            tuple([number(1, POS), number(2, POS)]),
            tuple([
              patternBinder,
              node(NodeType.INDEX, {
                children: [listRef, indexRef],
                position: POS,
              }),
            ]),
          ],
          position: POS,
        }),
      ])
    );

    const resolution = resolveSymbols(ast);
    expect(getBindingForReference(resolution, listRef)?.id).toBe(listBinder.id);
    expect(getBindingForReference(resolution, indexRef)).toBeNull();
  });

  it('marks nested mut destructuring bindings as mutable', () => {
    const xBinder = name('x', POS);
    const yBinder = name('y', POS);
    const xRef = name('x', POS);
    const yRef = name('y', POS);
    const ast = script(
      sequence([
        node(NodeType.DECLARE, {
          children: [
            node(NodeType.MUTABLE, {
              children: [tuple([xBinder, yBinder])],
              position: POS,
            }),
            tuple([number(1, POS), number(2, POS)]),
          ],
          position: POS,
        }),
        xRef,
        yRef,
      ])
    );

    const resolution = resolveSymbols(ast);
    expect(resolution.bindings.get(xBinder.id)?.mutable).toBe(true);
    expect(resolution.bindings.get(yBinder.id)?.mutable).toBe(true);
    expect(getBindingForReference(resolution, xRef)?.id).toBe(xBinder.id);
    expect(getBindingForReference(resolution, yRef)?.id).toBe(yBinder.id);
  });

  it('resolves nearest visible binding and restores outer binding after block exit', () => {
    const outerBinder: BinderSpec = {
      id: 'outer',
      name: 'x',
      mutable: false,
    };
    const innerBinder: BinderSpec = {
      id: 'inner',
      name: 'x',
      mutable: false,
    };
    const spec: ExprSpec = {
      kind: 'sequence',
      children: [
        {
          kind: 'declare',
          binder: outerBinder,
          value: { kind: 'literal' },
        },
        {
          kind: 'block',
          body: {
            kind: 'sequence',
            children: [
              {
                kind: 'declare',
                binder: innerBinder,
                value: { kind: 'literal' },
              },
              {
                kind: 'ref',
                ref: {
                  id: 'inner_ref',
                  name: 'x',
                  target: innerBinder.id,
                },
              },
            ],
          },
        },
        {
          kind: 'ref',
          ref: {
            id: 'outer_ref',
            name: 'x',
            target: outerBinder.id,
          },
        },
      ],
    };

    const actual = actualResolutionForSpec(spec);
    expect(actual.get('inner_ref')).toBe(innerBinder.id);
    expect(actual.get('outer_ref')).toBe(outerBinder.id);
  });

  it('resolves tuple, mutable, and parameter bindings', () => {
    const { lowered, resolution } = parseAndResolve(`
      pair := 1, 2;
      mut x := 0;
      a, b := pair;
      f := (p, q) -> p + q + x + a + b;
      f
    `);

    const names = collectNodes(
      lowered,
      (node) =>
        node.type === NodeType.NAME &&
        ['x', 'a', 'b', 'p', 'q'].includes(String(nameValue(node)))
    );

    const grouped = new Map<string, Tree[]>();
    for (const node of names) {
      const key = String(nameValue(node));
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(node);
    }

    expect(getBindingForReference(resolution, grouped.get('x')![1]!)?.id).toBe(
      grouped.get('x')![0]!.id
    );
    expect(getBindingForReference(resolution, grouped.get('a')![1]!)?.id).toBe(
      grouped.get('a')![0]!.id
    );
    expect(getBindingForReference(resolution, grouped.get('b')![1]!)?.id).toBe(
      grouped.get('b')![0]!.id
    );
    expect(getBindingForReference(resolution, grouped.get('p')![1]!)?.id).toBe(
      grouped.get('p')![0]!.id
    );
    expect(getBindingForReference(resolution, grouped.get('q')![1]!)?.id).toBe(
      grouped.get('q')![0]!.id
    );
  });

  it('leaves unresolved names unresolved and respects declaration order in sequences', () => {
    const { lowered, resolution } = parseAndResolve(`
      x;
      y;
      y := 0;
      y
    `);

    const xNames = collectNodes(
      lowered,
      (node) => node.type === NodeType.NAME && nameValue(node) === 'x'
    );
    const yNames = collectNodes(
      lowered,
      (node) => node.type === NodeType.NAME && nameValue(node) === 'y'
    );

    expect(getBindingForReference(resolution, xNames[0]!)).toBeNull();
    expect(getBindingForReference(resolution, yNames[0]!)).toBeNull();
    expect(getBindingForReference(resolution, yNames[2]!)?.id).toBe(yNames[1]!.id);
  });
});

describe('symbol resolution properties', () => {
  itProp.prop([fc.array(fc.integer(), { minLength: 1, maxLength: 40 })], {
    numRuns: 64,
  })('reference resolves to nearest visible binder oracle', (tape) => {
    const spec = buildResolverSpec(tape, { allowUnresolved: true });
    const expected = computeOracleResolution(spec);
    const actual = actualResolutionForSpec(spec);
    compareResolutionMaps(actual, expected);
  });

  itProp.prop([fc.array(fc.integer(), { minLength: 1, maxLength: 40 })], {
    numRuns: 64,
  })('closed fragments have no unresolved references', (tape) => {
    const spec = buildResolverSpec(tape, { allowUnresolved: false });
    const expected = computeOracleResolution(spec);
    const actual = actualResolutionForSpec(spec);
    compareResolutionMaps(actual, expected);
    expect([...expected.values()].every((bindingId) => bindingId !== null)).toBe(true);
  });

  it('closed fragment regression stays fully resolved', () => {
    const tape = [0, 0, 0, -1377654406, 0, 0, -1184473190, 79842183];
    const spec = buildResolverSpec(tape, { allowUnresolved: false });
    const expected = computeOracleResolution(spec);
    const actual = actualResolutionForSpec(spec);

    compareResolutionMaps(actual, expected);
    expect([...expected.entries()].filter(([, bindingId]) => bindingId === null)).toEqual(
      []
    );
  });

  itProp.prop(
    [
      fc.array(fc.integer(), { minLength: 1, maxLength: 40 }),
      fc.nat(),
    ],
    { numRuns: 64 }
  )('alpha-renaming a binder preserves resolution graph', (tape, pick) => {
    const spec = buildResolverSpec(tape, { allowUnresolved: true });
    const expected = computeOracleResolution(spec);
    const targeted = [...new Set([...expected.values()].filter((value) => value !== null))];
    fc.pre(targeted.length > 0);

    const binderId = targeted[pick % targeted.length]!;
    const refIds = new Set(
      [...expected.entries()]
        .filter(([, target]) => target === binderId)
        .map(([refId]) => refId)
    );
    const freshName = `fresh_${pick}`;
    const renamed = renameBinderInSpec(spec, binderId, refIds, freshName);

    compareResolutionMaps(
      actualResolutionForSpec(spec),
      actualResolutionForSpec(renamed)
    );
  });

  itProp.prop(
    [
      fc.array(fc.integer(), { minLength: 1, maxLength: 40 }),
      fc.nat(),
    ],
    { numRuns: 64 }
  )('renaming one binder does not perturb unrelated references', (tape, pick) => {
    const spec = buildResolverSpec(tape, { allowUnresolved: true });
    const expected = computeOracleResolution(spec);
    const targeted = [...new Set([...expected.values()].filter((value) => value !== null))];
    fc.pre(targeted.length > 0);

    const binderId = targeted[pick % targeted.length]!;
    const refIds = new Set(
      [...expected.entries()]
        .filter(([, target]) => target === binderId)
        .map(([refId]) => refId)
    );
    const renamed = renameBinderInSpec(spec, binderId, refIds, `fresh_${pick}`);
    const before = actualResolutionForSpec(spec);
    const after = actualResolutionForSpec(renamed);

    for (const [refId, target] of expected) {
      if (target === binderId) continue;
      expect(after.get(refId)).toBe(before.get(refId));
    }
  });
});

describe('effect pipeline alpha-renaming', () => {
  itProp.prop(
    [
      fc
        .tuple(
          fc.nat(),
          fc.nat(),
          fc.nat(),
          fc.nat()
        )
        .map(([a, b, c, d]) => [
          `alias_${a}`,
          `handler_${b}`,
          `callback_${c}`,
          `value_${d}`,
        ]),
    ],
    { numRuns: 32 }
  )('effect inference stays stable under local alpha-renaming', ([alias, handler, callback, value]) => {
    const original = `
      h := $a |> handle
      my_handler := h: handler fn (cb, v) { cb(v) }
      inject my_handler {
        result := h()
        result
      }
    `;
    const renamed = `
      ${alias} := $a |> handle
      ${handler} := ${alias}: handler fn (${callback}, ${value}) { ${callback}(${value}) }
      inject ${handler} {
        result := ${alias}()
        result
      }
    `;

    const originalAnalysis = analyzeEffectsFromSource(original);
    const renamedAnalysis = analyzeEffectsFromSource(renamed);
    const originalInject = collectNodes(
      originalAnalysis.lowered,
      (node) => node.type === NodeType.INJECT
    )[0]!;
    const renamedInject = collectNodes(
      renamedAnalysis.lowered,
      (node) => node.type === NodeType.INJECT
    )[0]!;

    expect(
      effectSummaryShape(
        originalAnalysis.analysis.summaries.get(originalAnalysis.lowered.id)!
      )
    ).toEqual(
      effectSummaryShape(
        renamedAnalysis.analysis.summaries.get(renamedAnalysis.lowered.id)!
      )
    );
    expect(
      effectSummaryShape(
        originalAnalysis.analysis.summaries.get(originalInject.id)!
      )
    ).toEqual(
      effectSummaryShape(
        renamedAnalysis.analysis.summaries.get(renamedInject.id)!
      )
    );
  });
});
