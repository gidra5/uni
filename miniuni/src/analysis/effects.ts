import { type Tree, NodeType } from '../ast.js';
import { atom, type EvalValue } from '../values.js';
import {
  type SymbolBinding,
  type SymbolResolution,
  getBindingForReference,
} from './symbols.js';

export type EffectSet = {
  values: EvalValue[];
  unknown: boolean;
};

export type EffectSummary = {
  emitted: EffectSet;
  handled: EffectSet;
  escaping: EffectSet;
  blocked: EffectSet;
};

type InternalEffectSummary = EffectSummary & {
  masked: EffectSet;
};

export type EffectAnalysis = {
  summaries: Map<string, EffectSummary>;
};

type StaticEffectValue =
  | {
      kind: 'effect';
      effect: EvalValue;
    }
  | {
      kind: 'handle_alias';
      effect: EvalValue;
    }
  | {
      kind: 'handler_record';
      effects: EffectSet;
    }
  | {
      kind: 'unknown';
    };

const isEffectEqual = (left: EvalValue, right: EvalValue) => Object.is(left, right);

export const emptyEffectSet = (): EffectSet => ({
  values: [],
  unknown: false,
});

export const emptyEffectSummary = (): EffectSummary => ({
  emitted: emptyEffectSet(),
  handled: emptyEffectSet(),
  escaping: emptyEffectSet(),
  blocked: emptyEffectSet(),
});

const emptyInternalEffectSummary = (): InternalEffectSummary => ({
  ...emptyEffectSummary(),
  masked: emptyEffectSet(),
});

const cloneEffectSet = (set: EffectSet): EffectSet => ({
  values: [...set.values],
  unknown: set.unknown,
});

const cloneInternalSummary = (
  summary: InternalEffectSummary
): InternalEffectSummary => ({
  emitted: cloneEffectSet(summary.emitted),
  handled: cloneEffectSet(summary.handled),
  escaping: cloneEffectSet(summary.escaping),
  blocked: cloneEffectSet(summary.blocked),
  masked: cloneEffectSet(summary.masked),
});

export const addEffect = (set: EffectSet, effect: EvalValue): EffectSet => {
  if (set.unknown) return set;
  if (set.values.some((candidate) => isEffectEqual(candidate, effect))) return set;
  return {
    unknown: false,
    values: [...set.values, effect],
  };
};

const unionEffectSets = (...sets: EffectSet[]): EffectSet => {
  let result = emptyEffectSet();
  for (const set of sets) {
    if (set.unknown) {
      result = { unknown: true, values: result.values };
      continue;
    }
    for (const effect of set.values) {
      result = addEffect(result, effect);
    }
  }
  return result;
};

const subtractEffectSets = (source: EffectSet, removed: EffectSet): EffectSet => {
  if (source.unknown || removed.unknown) {
    return {
      unknown: true,
      values: source.values.filter(
        (effect) => !removed.values.some((candidate) => isEffectEqual(candidate, effect))
      ),
    };
  }

  return {
    unknown: false,
    values: source.values.filter(
      (effect) => !removed.values.some((candidate) => isEffectEqual(candidate, effect))
    ),
  };
};

const intersectEffectSets = (left: EffectSet, right: EffectSet): EffectSet => {
  if (left.unknown || right.unknown) {
    return {
      unknown: true,
      values: left.values.filter((effect) =>
        right.values.some((candidate) => isEffectEqual(candidate, effect))
      ),
    };
  }

  return {
    unknown: false,
    values: left.values.filter((effect) =>
      right.values.some((candidate) => isEffectEqual(candidate, effect))
    ),
  };
};

const effectSetOf = (...effects: EvalValue[]): EffectSet => ({
  unknown: false,
  values: effects,
});

const effectSummaryFromChildren = (
  children: Tree[],
  summarize: (node: Tree) => InternalEffectSummary
) => {
  return children.reduce<InternalEffectSummary>(
    (acc, child) => {
      const summary = summarize(child);
      acc.emitted = unionEffectSets(acc.emitted, summary.emitted);
      acc.handled = unionEffectSets(acc.handled, summary.handled);
      acc.escaping = unionEffectSets(acc.escaping, summary.escaping);
      acc.blocked = unionEffectSets(acc.blocked, summary.blocked);
      acc.masked = unionEffectSets(acc.masked, summary.masked);
      return acc;
    },
    emptyInternalEffectSummary()
  );
};

const toPublicSummary = (summary: InternalEffectSummary): EffectSummary => ({
  emitted: cloneEffectSet(summary.emitted),
  handled: cloneEffectSet(summary.handled),
  escaping: cloneEffectSet(summary.escaping),
  blocked: cloneEffectSet(summary.blocked),
});

const isName = (node: Tree, name: string) =>
  node.type === NodeType.NAME && node.data.value === name;

const isHandleAliasBinding = (
  binding: SymbolBinding | null,
  resolveBindingValue: (binding: SymbolBinding | null) => StaticEffectValue
) => {
  if (binding === null) return null;
  const resolved = resolveBindingValue(binding);
  return resolved.kind === 'handle_alias' ? resolved.effect : null;
};

const collectHandlerKeys = (
  node: Tree,
  resolution: SymbolResolution,
  resolveBindingValue: (binding: SymbolBinding | null) => StaticEffectValue
): EffectSet => {
  const fromReference = (reference: Tree): EffectSet => {
    if (reference.type !== NodeType.NAME) return { unknown: true, values: [] };
    const binding = getBindingForReference(resolution, reference);
    if (binding === null) return { unknown: true, values: [] };
    const resolved = resolveBindingValue(binding);
    if (resolved.kind !== 'handler_record') return { unknown: true, values: [] };
    return resolved.effects;
  };

  switch (node.type) {
    case NodeType.TUPLE:
      return node.children.reduce<EffectSet>(
        (acc, child) => unionEffectSets(acc, collectHandlerKeys(child, resolution, resolveBindingValue)),
        emptyEffectSet()
      );
    case NodeType.LABEL: {
      const [keyNode] = node.children;
      if (keyNode === undefined) return { unknown: true, values: [] };
      if (keyNode.type === NodeType.NAME) {
        const binding = getBindingForReference(resolution, keyNode);
        if (binding === null) return effectSetOf(atom(keyNode.data.value));
        return resolveEffectList(keyNode, resolution, resolveBindingValue);
      }
      if (keyNode.type === NodeType.SQUARE_BRACKETS) {
        return resolveEffectList(
          keyNode.children[0]!,
          resolution,
          resolveBindingValue
        );
      }
      return resolveEffectList(keyNode, resolution, resolveBindingValue);
    }
    case NodeType.NAME:
      return fromReference(node);
    default:
      return { unknown: true, values: [] };
  }
};

const resolveEffectList = (
  node: Tree,
  resolution: SymbolResolution,
  resolveBindingValue: (binding: SymbolBinding | null) => StaticEffectValue
): EffectSet => {
  switch (node.type) {
    case NodeType.ATOM:
      return effectSetOf(atom(node.data.name));
    case NodeType.TUPLE:
      return node.children.reduce<EffectSet>(
        (acc, child) => unionEffectSets(acc, resolveEffectList(child, resolution, resolveBindingValue)),
        emptyEffectSet()
      );
    case NodeType.PARENS:
      return resolveEffectList(node.children[0]!, resolution, resolveBindingValue);
    case NodeType.NAME: {
      const binding = getBindingForReference(resolution, node);
      const resolved = resolveBindingValue(binding);
      if (resolved.kind === 'effect') return effectSetOf(resolved.effect);
      if (resolved.kind === 'handle_alias') return effectSetOf(resolved.effect);
      if (resolved.kind === 'handler_record') return resolved.effects;
      return { unknown: true, values: [] };
    }
    case NodeType.SQUARE_BRACKETS:
      return resolveEffectList(node.children[0]!, resolution, resolveBindingValue);
    default:
      return { unknown: true, values: [] };
  }
};

const inferApplicationEffects = (
  node: Tree,
  resolution: SymbolResolution,
  resolveBindingValue: (binding: SymbolBinding | null) => StaticEffectValue
): EffectSet => {
  if (node.type !== NodeType.APPLICATION) return emptyEffectSet();
  const [fnNode] = node.children;
  if (!fnNode) return emptyEffectSet();

  if (fnNode.type === NodeType.APPLICATION) {
    const [handleNode, effectNode] = fnNode.children;
    if (handleNode && effectNode && isName(handleNode, 'handle')) {
      return resolveEffectList(effectNode, resolution, resolveBindingValue);
    }
  }

  if (fnNode.type === NodeType.NAME) {
    const binding = getBindingForReference(resolution, fnNode);
    const effect = isHandleAliasBinding(binding, resolveBindingValue);
    if (effect !== null) return effectSetOf(effect);
  }

  return emptyEffectSet();
};

export const inferEffects = (
  ast: Tree,
  resolution: SymbolResolution
): EffectAnalysis => {
  const summaries = new Map<string, EffectSummary>();
  const bindingValueCache = new Map<string, StaticEffectValue>();
  const resolvingBindings = new Set<string>();
  const breakEffects = effectSetOf(atom('break'), atom('continue'));
  const functionEffects = effectSetOf(atom('return'));

  const resolveBindingValue = (
    binding: SymbolBinding | null
  ): StaticEffectValue => {
    if (binding === null || binding.initializer === null) {
      return { kind: 'unknown' };
    }
    if (bindingValueCache.has(binding.id)) return bindingValueCache.get(binding.id)!;
    if (resolvingBindings.has(binding.id)) return { kind: 'unknown' };

    resolvingBindings.add(binding.id);
    let resolved: StaticEffectValue = { kind: 'unknown' };
    const initializer = binding.initializer;

    if (initializer.type === NodeType.ATOM) {
      resolved = { kind: 'effect', effect: atom(initializer.data.name) };
    } else if (
      initializer.type === NodeType.APPLICATION &&
      initializer.children[0]?.type === NodeType.NAME &&
      initializer.children[0].data.value === 'handle'
    ) {
      const effectSet = resolveEffectList(
        initializer.children[1]!,
        resolution,
        resolveBindingValue
      );
      if (!effectSet.unknown && effectSet.values.length === 1) {
        resolved = { kind: 'handle_alias', effect: effectSet.values[0]! };
      }
    } else {
      const handlerKeys = collectHandlerKeys(
        initializer,
        resolution,
        resolveBindingValue
      );
      if (!handlerKeys.unknown && handlerKeys.values.length > 0) {
        resolved = { kind: 'handler_record', effects: handlerKeys };
      }
    }

    resolvingBindings.delete(binding.id);
    bindingValueCache.set(binding.id, resolved);
    return resolved;
  };

  const summarize = (node: Tree): InternalEffectSummary => {
    const childrenSummary = effectSummaryFromChildren(node.children, summarize);
    const summary = cloneInternalSummary(childrenSummary);

    switch (node.type) {
      case NodeType.APPLICATION: {
        const emittedHere = inferApplicationEffects(
          node,
          resolution,
          resolveBindingValue
        );
        summary.emitted = unionEffectSets(summary.emitted, emittedHere);
        summary.escaping = unionEffectSets(summary.escaping, emittedHere);
        break;
      }

      case NodeType.INJECT: {
        const [handlersNode, bodyNode] = node.children;
        const handledHere = handlersNode
          ? collectHandlerKeys(handlersNode, resolution, resolveBindingValue)
          : emptyEffectSet();
        const bodySummary = bodyNode
          ? summarize(bodyNode)
          : emptyInternalEffectSummary();
        const bypassedHere = intersectEffectSets(bodySummary.masked, handledHere);
        const effectiveHandled = subtractEffectSets(handledHere, bypassedHere);

        summary.handled = unionEffectSets(summary.handled, effectiveHandled);
        summary.escaping = unionEffectSets(
          handlersNode ? summarize(handlersNode).escaping : emptyEffectSet(),
          subtractEffectSets(bodySummary.escaping, effectiveHandled)
        );
        summary.masked = subtractEffectSets(bodySummary.masked, bypassedHere);
        break;
      }

      case NodeType.WITHOUT: {
        const [effectsNode, bodyNode] = node.children;
        const forbidden = effectsNode
          ? resolveEffectList(effectsNode, resolution, resolveBindingValue)
          : emptyEffectSet();
        const effectsSummary = effectsNode
          ? summarize(effectsNode)
          : emptyInternalEffectSummary();
        const bodySummary = bodyNode
          ? summarize(bodyNode)
          : emptyInternalEffectSummary();
        const blockedHere = intersectEffectSets(bodySummary.escaping, forbidden);

        summary.blocked = unionEffectSets(
          effectsSummary.blocked,
          bodySummary.blocked,
          blockedHere
        );
        summary.escaping = unionEffectSets(
          effectsSummary.escaping,
          subtractEffectSets(bodySummary.escaping, forbidden)
        );
        summary.masked = unionEffectSets(
          effectsSummary.masked,
          subtractEffectSets(bodySummary.masked, forbidden)
        );
        break;
      }

      case NodeType.MASK: {
        const [effectsNode, bodyNode] = node.children;
        const maskedHere = effectsNode
          ? resolveEffectList(effectsNode, resolution, resolveBindingValue)
          : emptyEffectSet();
        const effectsSummary = effectsNode
          ? summarize(effectsNode)
          : emptyInternalEffectSummary();
        const bodySummary = bodyNode
          ? summarize(bodyNode)
          : emptyInternalEffectSummary();

        summary.escaping = unionEffectSets(
          effectsSummary.escaping,
          bodySummary.escaping
        );
        summary.masked = unionEffectSets(
          effectsSummary.masked,
          bodySummary.masked,
          intersectEffectSets(bodySummary.escaping, maskedHere)
        );
        break;
      }

      case NodeType.BLOCK: {
        summary.handled = unionEffectSets(summary.handled, breakEffects);
        summary.escaping = subtractEffectSets(summary.escaping, breakEffects);
        summary.masked = subtractEffectSets(summary.masked, breakEffects);
        break;
      }

      case NodeType.FUNCTION: {
        summary.handled = unionEffectSets(summary.handled, functionEffects);
        summary.escaping = subtractEffectSets(summary.escaping, functionEffects);
        summary.masked = subtractEffectSets(summary.masked, functionEffects);
        break;
      }

      default:
        break;
    }

    summaries.set(node.id, toPublicSummary(summary));
    return summary;
  };

  summarize(ast);
  return { summaries };
};
