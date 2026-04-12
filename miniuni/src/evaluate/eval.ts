import type { CompileContext, EvalContext } from './context.js';
import { type Position } from '../position.js';
import { assert } from '../utils.js';
import {
  type CallSite,
  type EvalContinuation,
  type EvalContinuationFrame,
  createEffect,
  type EvalEffect,
  type EvalFunction,
  type EvalRecord,
  type EvalValue,
  isEffect,
  isHandler,
  recordGet,
  recordHas,
} from '../values.js';

export const ReturnHandler = Symbol('return_handler');
export const MaskEffect = Symbol('effect mask');

const createContinuationFrame = (
  kind: 'flatMap' | 'map',
  context: EvalContext,
  map: (value: EvalValue, context: EvalContext) => Promise<EvalValue>
): EvalContinuationFrame => ({ context, kind, map });

const createReplaceContextFrame = (
  context: EvalContext
): EvalContinuationFrame => ({
  context,
  kind: 'replaceContext',
});

const isContinuationFrame = (
  continuation: EvalContinuation
): continuation is EvalContinuationFrame => {
  return typeof continuation !== 'function';
};

const queueContinuation = (
  effect: EvalEffect,
  context: EvalContext,
  continuation: EvalContinuationFrame
): EvalEffect => {
  effect.env = context.env;
  effect.continuations.push(continuation);
  return effect;
};

export const handleEffects = async (
  handlers: EvalRecord,
  value: EvalValue,
  position: Position,
  context: EvalContext,
  compileContext: CompileContext
): Promise<EvalValue> => {
  const cs: CallSite = [position, context, compileContext];

  if (!isEffect(value)) {
    const returnHandler = recordGet(handlers, ReturnHandler);
    if (returnHandler === null) return value;
    assert(
      typeof returnHandler === 'function',
      'expected return handler to be a function'
    );
    return returnHandler(cs, value);
  }

  if (value.effect === MaskEffect && recordHas(handlers, value.value)) {
    const resumed = await runEffectContinuations(value.continuations, cs, null);
    return await mapEffect(resumed, context, async (value, context) => {
      return await handleEffects(
        handlers,
        value,
        position,
        context,
        compileContext
      );
    });
  }

  if (!recordHas(handlers, value.effect)) {
    return await mapEffect(value, context, async (value, context) => {
      return await handleEffects(
        handlers,
        value,
        position,
        context,
        compileContext
      );
    });
  }

  const handlerValue = recordGet(handlers, value.effect);
  context.effectTrace?.recordHandled(value.effect);
  const continueWith = async (cs: CallSite, resumedValue: EvalValue) => {
    const continued = await runEffectContinuations(
      value.continuations,
      cs,
      resumedValue
    );
    return await handleEffects(
      handlers,
      continued,
      position,
      context,
      compileContext
    );
  };
  if (!isHandler(handlerValue)) return await continueWith(cs, handlerValue);

  if (handlerValue.singleShot) {
    const callback: EvalFunction = async (cs, resumedValue) => {
      return await continueWith(cs, resumedValue);
    };
    return await handlerValue.handler(cs, [callback, value.value]);
  }

  const env = value.env.copyUpTo(context.env);
  const callback: EvalFunction = async (cs, resumedValue) => {
    value.env.replace(env, context.env);
    return await continueWith(cs, resumedValue);
  };

  return await handlerValue.handler(cs, [callback, value.value]);
};

export const replaceEffectContext = (
  value: EvalValue,
  context: EvalContext
): Promise<EvalValue> => {
  if (!isEffect(value)) return Promise.resolve(value);
  value.env = context.env;
  const last = value.continuations.at(-1);
  if (
    !last ||
    !isContinuationFrame(last) ||
    last.kind !== 'replaceContext' ||
    last.context !== context
  ) {
    value.continuations.push(createReplaceContextFrame(context));
  }
  return Promise.resolve(value);
};

export const mapEffect = (
  value: EvalValue,
  context: EvalContext,
  map: (v: EvalValue, context: EvalContext) => Promise<EvalValue>
): Promise<EvalValue> => {
  if (isEffect(value)) {
    value.continuations.push(createContinuationFrame('map', context, map));
    return Promise.resolve(value);
  }
  return map(value, context);
};

export const flatMapEffect = (
  value: EvalValue,
  context: EvalContext,
  map: (v: EvalValue, context: EvalContext) => Promise<EvalValue>
): Promise<EvalValue> => {
  if (isEffect(value)) {
    value.continuations.push(createContinuationFrame('flatMap', context, map));
    return Promise.resolve(value);
  }
  return map(value, context);
};

const runEffectContinuations = async (
  continuations: EvalContinuation[],
  cs: CallSite,
  value: EvalValue
) => {
  for (let index = 0; index < continuations.length; index++) {
    const continuation = continuations[index]!;
    if (!isContinuationFrame(continuation)) {
      value = await continuation(cs, value);
      continue;
    }

    if (continuation.kind === 'replaceContext') {
      if (isEffect(value)) {
        value = queueContinuation(value, continuation.context, continuation);
      }
      continue;
    }

    if (continuation.kind === 'flatMap' && isEffect(value)) {
      value = queueContinuation(value, continuation.context, continuation);
      continue;
    }

    value = await continuation.map(value, continuation.context);
  }
  return value;
};
