import { isEffect, type EvalValue } from '../values.js';
import { MaskEffect } from '../evaluate/eval.js';
import {
  addEffect,
  emptyEffectSummary,
  type EffectSummary,
} from './effects.js';

type MutableEffectSummary = EffectSummary;

export type RuntimeEffectTrace = {
  enterNode: (nodeId: string) => void;
  leaveNode: (nodeId: string) => void;
  recordNodeResult: (nodeId: string, result: EvalValue) => void;
  recordHandled: (effect: EvalValue) => void;
  recordBlocked: (effect: EvalValue) => void;
  summaries: Map<string, MutableEffectSummary>;
};

const cloneSummary = (summary: EffectSummary): EffectSummary => ({
  emitted: { unknown: summary.emitted.unknown, values: [...summary.emitted.values] },
  handled: { unknown: summary.handled.unknown, values: [...summary.handled.values] },
  escaping: { unknown: summary.escaping.unknown, values: [...summary.escaping.values] },
  blocked: { unknown: summary.blocked.unknown, values: [...summary.blocked.values] },
});

export const createRuntimeEffectTrace = (): RuntimeEffectTrace => {
  const stack: string[] = [];
  const summaries = new Map<string, MutableEffectSummary>();

  const ensureSummary = (nodeId: string) => {
    if (!summaries.has(nodeId)) summaries.set(nodeId, emptyEffectSummary());
    return summaries.get(nodeId)!;
  };

  const recordForStack = (
    kind: keyof EffectSummary,
    effect: EvalValue
  ) => {
    for (const nodeId of stack) {
      const summary = ensureSummary(nodeId);
      summary[kind] = addEffect(summary[kind], effect);
    }
  };

  return {
    enterNode: (nodeId) => {
      ensureSummary(nodeId);
      stack.push(nodeId);
    },
    leaveNode: (nodeId) => {
      const popped = stack.pop();
      if (popped !== nodeId) {
        throw new Error(`effect trace stack mismatch: expected ${nodeId}, got ${String(popped)}`);
      }
    },
    recordNodeResult: (nodeId, result) => {
      if (!isEffect(result)) return;
      const effect =
        result.effect === MaskEffect ? result.value : result.effect;
      recordForStack('emitted', effect);
      const summary = ensureSummary(nodeId);
      summary.escaping = addEffect(summary.escaping, effect);
    },
    recordHandled: (effect) => {
      recordForStack('handled', effect);
    },
    recordBlocked: (effect) => {
      recordForStack('blocked', effect);
    },
    summaries,
  };
};

export const summarizeRuntimeEffectTrace = (
  trace: RuntimeEffectTrace
): Map<string, EffectSummary> => {
  const hasObservedEffects = (summary: EffectSummary) =>
    summary.emitted.values.length > 0 ||
    summary.emitted.unknown ||
    summary.handled.values.length > 0 ||
    summary.handled.unknown ||
    summary.escaping.values.length > 0 ||
    summary.escaping.unknown ||
    summary.blocked.values.length > 0 ||
    summary.blocked.unknown;

  return new Map(
    [...trace.summaries.entries()]
      .filter(([, summary]) => hasObservedEffects(summary))
      .map(([nodeId, summary]) => [nodeId, cloneSummary(summary)])
  );
};
