import { type Tree, NodeType } from '../ast.js';

export type SymbolBinding = {
  id: string;
  initializer: Tree | null;
  kind: 'declare' | 'parameter';
  maybe: boolean;
  mutable: boolean;
  name: string | symbol;
  node: Tree;
};

export type SymbolResolution = {
  bindings: Map<string, SymbolBinding>;
  references: Map<string, SymbolBinding>;
};

type Scope = Map<string | symbol, SymbolBinding>;
type BindingCollectionOptions = {
  initializer: Tree | null;
  kind: SymbolBinding['kind'];
  maybe: boolean;
  mutable: boolean;
};

const newScope = (parent: Scope | null = null): Scope =>
  new Map(parent ? [...parent.entries()] : []);

export const getBindingForReference = (
  resolution: SymbolResolution,
  node: Tree
): SymbolBinding | null => {
  return resolution.references.get(node.id) ?? null;
};

export const resolveSymbols = (ast: Tree): SymbolResolution => {
  const bindings = new Map<string, SymbolBinding>();
  const references = new Map<string, SymbolBinding>();

  const createBinding = (
    pattern: Tree,
    { initializer, kind, maybe, mutable }: BindingCollectionOptions
  ): SymbolBinding => {
    return {
      id: pattern.id,
      initializer,
      kind,
      maybe,
      mutable,
      name: pattern.data.value,
      node: pattern,
    };
  };

  const addBindings = (
    scope: Scope,
    introduced: SymbolBinding[],
    { register = true }: { register?: boolean } = {}
  ) => {
    for (const binding of introduced) {
      if (register) bindings.set(binding.id, binding);
      scope.set(binding.name, binding);
    }
  };

  const walkSequence = (children: Tree[], scope: Scope) => {
    for (const child of children) {
      walk(child, scope);
    }
  };

  const collectPatternBindings = (
    pattern: Tree,
    scope: Scope,
    options: BindingCollectionOptions,
    patternBindings: Scope = new Map(),
    outerScope: Scope = scope
  ): SymbolBinding[] => {
    switch (pattern.type) {
      case NodeType.NAME: {
        const existingBinding = patternBindings.get(pattern.data.value);
        if (existingBinding) {
          references.set(pattern.id, existingBinding);
          return [];
        }

        const binding = createBinding(pattern, options);
        patternBindings.set(binding.name, binding);
        return [binding];
      }

      case NodeType.MUTABLE: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectPatternBindings(
          inner,
          scope,
          { ...options, mutable: true },
          patternBindings,
          outerScope
        );
      }

      case NodeType.EXPORT:
      case NodeType.PARENS:
      case NodeType.SPREAD: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectPatternBindings(
          inner,
          scope,
          options,
          patternBindings,
          outerScope
        );
      }

      case NodeType.LIKE: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectPatternBindings(
          inner,
          scope,
          { ...options, maybe: true },
          patternBindings,
          outerScope
        );
      }

      case NodeType.STRICT: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectPatternBindings(
          inner,
          scope,
          { ...options, maybe: false },
          patternBindings,
          outerScope
        );
      }

      case NodeType.PIN: {
        const [expr] = pattern.children;
        if (expr) walk(expr, scope);
        return [];
      }

      case NodeType.NOT: {
        const [inner] = pattern.children;
        if (inner)
          collectPatternBindings(inner, scope, options, patternBindings, outerScope);
        return [];
      }

      case NodeType.SQUARE_BRACKETS: {
        const [expr] = pattern.children;
        if (expr) walk(expr, scope);
        return [];
      }

      case NodeType.INDEX: {
        const [target, index] = pattern.children;
        if (target) walk(target, outerScope);
        if (index) walk(index, outerScope);
        return [];
      }

      case NodeType.LABEL: {
        const [keyNode, valuePattern] = pattern.children;
        if (keyNode?.type === NodeType.SQUARE_BRACKETS) {
          const [expr] = keyNode.children;
          if (expr) walk(expr, scope);
        } else if (keyNode && keyNode.type !== NodeType.NAME) {
          walk(keyNode, scope);
        }
        if (!valuePattern) return [];
        return collectPatternBindings(
          valuePattern,
          scope,
          options,
          patternBindings,
          outerScope
        );
      }

      case NodeType.ASSIGN: {
        const [inner, expr] = pattern.children;
        if (expr) walk(expr, scope);
        if (!inner) return [];
        return collectPatternBindings(
          inner,
          scope,
          options,
          patternBindings,
          outerScope
        );
      }

      case NodeType.BIND: {
        const [left, right] = pattern.children;
        const leftBindings = left
          ? collectPatternBindings(left, scope, options, patternBindings, outerScope)
          : [];
        const rightBindings = right
          ? collectPatternBindings(right, scope, options, patternBindings, outerScope)
          : [];
        return [...leftBindings, ...rightBindings];
      }

      case NodeType.TUPLE:
      case NodeType.RECORD: {
        const patternScope = newScope(scope);
        const introduced: SymbolBinding[] = [];
        for (const child of pattern.children) {
          const childBindings = collectPatternBindings(
            child,
            patternScope,
            options,
            patternBindings,
            outerScope
          );
          introduced.push(...childBindings);
          addBindings(patternScope, childBindings, { register: false });
        }
        return introduced;
      }

      default:
        for (const child of pattern.children) {
          walk(child, scope);
        }
        return [];
    }
  };

  const collectNegativePatternBindings = (
    pattern: Tree,
    scope: Scope,
    options: BindingCollectionOptions,
    patternBindings: Scope = new Map(),
    outerScope: Scope = scope
  ): SymbolBinding[] => {
    switch (pattern.type) {
      case NodeType.NAME:
      case NodeType.PIN:
      case NodeType.SQUARE_BRACKETS:
      case NodeType.INDEX:
        return [];

      case NodeType.MUTABLE: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectNegativePatternBindings(
          inner,
          scope,
          { ...options, mutable: true },
          patternBindings,
          outerScope
        );
      }

      case NodeType.EXPORT:
      case NodeType.PARENS:
      case NodeType.SPREAD: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectNegativePatternBindings(
          inner,
          scope,
          options,
          patternBindings,
          outerScope
        );
      }

      case NodeType.LIKE: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectNegativePatternBindings(
          inner,
          scope,
          { ...options, maybe: true },
          patternBindings,
          outerScope
        );
      }

      case NodeType.STRICT: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectNegativePatternBindings(
          inner,
          scope,
          { ...options, maybe: false },
          patternBindings,
          outerScope
        );
      }

      case NodeType.NOT: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectPatternBindings(
          inner,
          scope,
          options,
          patternBindings,
          outerScope
        );
      }

      case NodeType.LABEL: {
        const [, valuePattern] = pattern.children;
        if (!valuePattern) return [];
        return collectNegativePatternBindings(
          valuePattern,
          scope,
          options,
          patternBindings,
          outerScope
        );
      }

      case NodeType.ASSIGN: {
        const [inner] = pattern.children;
        if (!inner) return [];
        return collectNegativePatternBindings(
          inner,
          scope,
          options,
          patternBindings,
          outerScope
        );
      }

      case NodeType.BIND: {
        const [left, right] = pattern.children;
        return [
          ...(left
            ? collectNegativePatternBindings(
                left,
                scope,
                options,
                patternBindings,
                outerScope
              )
            : []),
          ...(right
            ? collectNegativePatternBindings(
                right,
                scope,
                options,
                patternBindings,
                outerScope
              )
            : []),
        ];
      }

      case NodeType.TUPLE:
      case NodeType.RECORD: {
        const patternScope = newScope(scope);
        const introduced: SymbolBinding[] = [];
        for (const child of pattern.children) {
          introduced.push(
            ...collectNegativePatternBindings(
              child,
              patternScope,
              options,
              patternBindings,
              outerScope
            )
          );
        }
        return introduced;
      }

      default:
        return [];
    }
  };

  const walk = (node: Tree, scope: Scope) => {
    switch (node.type) {
      case NodeType.SCRIPT:
      case NodeType.MODULE:
        walkSequence(node.children, newScope(scope));
        return;

      case NodeType.SEQUENCE:
        walkSequence(node.children, scope);
        return;

      case NodeType.MASK:
      case NodeType.WITHOUT:
      case NodeType.INJECT: {
        const [expr, body] = node.children;
        if (expr) walk(expr, scope);
        if (body) walk(body, newScope(scope));
        return;
      }

      case NodeType.BLOCK: {
        const [body] = node.children;
        if (body) walk(body, newScope(scope));
        return;
      }

      case NodeType.IF_ELSE: {
        const [condition, whenTrue, whenFalse] = node.children;
        if (condition?.type === NodeType.IS) {
          const [expr, pattern] = condition.children;
          if (expr) walk(expr, scope);

          const trueScope = newScope(scope);
          const falseScope = newScope(scope);
          if (pattern) {
            const patternScope = newScope(scope);
            addBindings(
              trueScope,
              collectPatternBindings(
                pattern,
                patternScope,
                {
                  initializer: null,
                  kind: 'parameter',
                  maybe: false,
                  mutable: false,
                },
                new Map(),
                scope
              )
            );
            addBindings(
              falseScope,
              collectNegativePatternBindings(
                pattern,
                newScope(scope),
                {
                  initializer: null,
                  kind: 'parameter',
                  maybe: false,
                  mutable: false,
                },
                new Map(),
                scope
              )
            );
          }
          if (whenTrue) walk(whenTrue, trueScope);
          if (whenFalse) walk(whenFalse, falseScope);
          return;
        }

        if (condition) walk(condition, scope);
        if (whenTrue) walk(whenTrue, newScope(scope));
        if (whenFalse) walk(whenFalse, newScope(scope));
        return;
      }

      case NodeType.MATCH_CASE: {
        const [pattern, body] = node.children;
        const branchScope = newScope(scope);
        if (pattern) {
          addBindings(
            branchScope,
            collectPatternBindings(pattern, branchScope, {
              initializer: null,
              kind: 'parameter',
              maybe: false,
              mutable: false,
            })
          );
        }
        if (body) walk(body, branchScope);
        return;
      }

      case NodeType.FUNCTION: {
        const [pattern, body] = node.children;
        const fnScope = newScope(scope);
        if (pattern) {
          addBindings(
            fnScope,
            collectPatternBindings(pattern, fnScope, {
              initializer: null,
              kind: 'parameter',
              maybe: false,
              mutable: false,
            })
          );
        }
        if (body) walk(body, fnScope);
        return;
      }

      case NodeType.DECLARE: {
        const [pattern, expr] = node.children;
        if (expr) walk(expr, scope);
        if (pattern) {
          addBindings(
            scope,
            collectPatternBindings(pattern, scope, {
              initializer: expr ?? null,
              kind: 'declare',
              maybe: false,
              mutable: false,
            })
          );
        }
        return;
      }

      case NodeType.IMPORT: {
        const [pattern] = node.children;
        if (pattern) {
          addBindings(
            scope,
            collectPatternBindings(pattern, scope, {
              initializer: null,
              kind: 'declare',
              maybe: false,
              mutable: false,
            })
          );
        }
        return;
      }

      case NodeType.IS: {
        const [expr, pattern] = node.children;
        if (expr) walk(expr, scope);
        if (pattern) {
          const patternScope = newScope(scope);
          addBindings(
            patternScope,
            [
              ...collectPatternBindings(pattern, patternScope, {
                initializer: null,
                kind: 'parameter',
                maybe: false,
                mutable: false,
              }),
              ...collectNegativePatternBindings(pattern, patternScope, {
                initializer: null,
                kind: 'parameter',
                maybe: false,
                mutable: false,
              }),
            ]
          );
        }
        return;
      }

      case NodeType.NAME: {
        const binding = scope.get(node.data.value);
        if (binding) references.set(node.id, binding);
        return;
      }

      default:
        for (const child of node.children) {
          walk(child, scope);
        }
        return;
    }
  };

  walk(ast, newScope());
  return { bindings, references };
};
