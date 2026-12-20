import { NodeType, Tree } from '../ast';
import { inject, Injectable, register } from '../injector';
import { unreachable } from '../utils';

type Id = number;
type Constraint =
  | { type: 'var-var'; var: Id; var2: Id }
  | { type: 'var-fn'; var: Id; args: Id; ret: Id }
  | { type: 'var-int'; var: Id };
type Type = { type: 'fn'; args: Type; ret: Type } | { type: 'int' };
type VarType =
  | { type: 'var'; id: Id }
  | { type: 'fn'; args: VarType; ret: VarType }
  | { type: 'int' };

type TypeDistribution = (type: Type) => number;

const nextId = () => {
  const id = inject(Injectable.TypeNextId);
  register(Injectable.TypeNextId, id + 1);
  return id;
};

const typecheck = (node: Tree) => {
  const variables = new Set<Id>();
  const constraints = new Set<Constraint>();

  const collectConstraints = (node: Tree) => {
    for (const child of node.children) {
      collectConstraints(child);
    }

    const typeId = nextId();
    variables.add(typeId);
    node.data.typeId = typeId;

    switch (node.type) {
      case NodeType.FUNCTION: {
        const argTypeId = node.children[0].data.typeId;
        const retTypeId = node.children[1].data.typeId;
        constraints.add({
          type: 'var-fn',
          var: typeId,
          args: argTypeId,
          ret: retTypeId,
        });
        break;
      }
      case NodeType.APPLICATION: {
        const fnTypeId = node.children[0].data.typeId;
        const argTypeId = node.children[1].data.typeId;
        constraints.add({
          type: 'var-fn',
          var: fnTypeId,
          args: argTypeId,
          ret: typeId,
        });
        break;
      }
      case NodeType.NUMBER: {
        constraints.add({
          type: 'var-int',
          var: typeId,
        });
        break;
      }
      default:
        unreachable();
    }
  };
  collectConstraints(node);

  return constraints;
};

// distribution over types
const queryVarType =
  (constraints: Set<Constraint>, p: (types: Map<Id, Type>) => number) =>
  (id: Id) =>
  (type: Type): number => {
    return 0;
  };

// non empty support
const queryTypesafe =
  (constraints: Set<Constraint>, p: (types: Map<Id, Type>) => number) =>
  (): boolean => {
    return true;
  };

// if 1 then type of the var is unique
const queryVarTypeUnique =
  (constraints: Set<Constraint>, p: (types: Map<Id, Type>) => number) =>
  (id: Id): number => {
    return 1;
    // measure "uniqueness" as 1-sum(t in all types, p(id, t)^2)
  };

const satisfies = (types: Map<Id, Type>, c: Constraint): number => {
  const varType = types.get(c.var);
  if (!varType) return 0;
  switch (c.type) {
    case 'var-var':
      return varType === types.get(c.var2);
    case 'var-fn':
      return (
        varType.type === 'fn' &&
        varType.args === c.args &&
        varType.ret === c.ret
      );
    case 'var-int':
      return varType.type === 'int';
  }
};

const forward = (c: Constraint) => {
  switch (c.type) {
    case 'var-fn':
      return;
  }
};

const p =
  (constraints: Set<Constraint>, p: (types: Map<Id, Type>) => number) =>
  (types: Map<Id, Type>) => {
    return (
      p(types) * constraints.values().reduce((acc, c) => acc * satisfies(c), 0)
    );
  };

export const pc = (
  conclusion: Map<Id, Type>,
  premises: Map<Id, Type>,
  p: (types: Map<Id, Type>) => number
) => {
  const min = Math.max(0, p(premises) + p(conclusion) - 1);
  const max = Math.min(p(premises), p(conclusion));
  return { min, max };
};

const pt = (depth: number): TypeDistribution => {
  if (depth === 1)
    return (t) => {
      switch (t.type) {
        case 'fn':
          return 0;
        case 'int':
          return 1;
      }
    };

  const _pt = pt(depth - 1);
  return (t) => {
    const arrowW = (depth - 1) / (2 * depth);
    switch (t.type) {
      case 'fn':
        return arrowW * _pt(t.args) * _pt(t.ret);
      case 'int':
        return 1 - arrowW;
    }
  };
};

const pts = (depth: number) => {
  const _pt = pt(depth);
  return (types: Map<Id, Type>): number => {
    return types.values().reduce((acc, t) => acc * _pt(t), 0);
  };
};

const ops: WeightOps = {
  prior,

  one: () => (_) => 1,

  int: () => (t) => (t.type === 'int' ? 1 : 0),

  mul:
    (...ws) =>
    (t) =>
      ws.reduce((x, w) => x * w(t), 1),

  arrow: (args, ret) => (t) =>
    t.type === 'fn' ? args(t.args) * ret(t.ret) : 0,

  left: (fn, ret) => (a) =>
    sumTypes((b) => fn({ type: 'fn', args: a, ret: b }) * ret(b)),

  right: (fn, args) => (b) =>
    sumTypes((a) => fn({ type: 'fn', args: a, ret: b }) * args(a)),

  sum: (w) => sumTypes(w),
};

/* 

Factor phase
For each factor \(F_r\), and each adjacent variable \(X_i\):
factorToVar[e] =
  factor.send(
    variable,
    v => varToFactor[edge(factor, v)]
  );

So a function constraint automatically invokes arrow, left, or right.
Variable phase
For each edge \(X_i\to F_r\):
\[
m_{i\to r}(t)
=
\mu(t)
\prod_{\substack{s\in N(i)\\s\ne r}}
m_{s\to i}(t).
\]
Implementation:
for (const edge of edges) {
  let m = algebra.prior();

  for (const other of variableEdges[edge.variable]) {
    if (other.id === edge.id)
      continue;

    m = algebra.mul(
      m,
      factorToVar[other.id]
    );
  }

  nextVarToFactor[edge.id] = m;
}



varToFactor: Weight[];
factorToVar: Weight[];

At construction:
for (const edge of edges) {
  varToFactor[edge.id] = algebra.prior();
  factorToVar[edge.id] = algebra.one();
}

https://chatgpt.com/s/t_6ab82f3716608191861ba0287f3b5e50
*/
type Factor = (
  target: Id,
  incoming: (v: Id) => TypeDistribution
) => TypeDistribution;

const constraintToFactor = (c: Constraint): Factor => {
  switch (c.type) {
    case 'var-var':
      return (target, incoming) => {
        if (target === c.var) return incoming(c.var2);

        return incoming(c.var);
      };
    case 'var-int':
      return (target, incoming) => {
        return algebra.int();
      };
    case 'var-fn':
      return (target, incoming) => {
        if (target === c.var) {
          return algebra.arrow(incoming(c.args), incoming(c.ret));
        }

        if (target === c.args) {
          return algebra.left(incoming(c.var), incoming(c.ret));
        }

        return algebra.right(incoming(c.var), incoming(c.args));
      };
  }
};
class Engine {
  constructor(
    constraints: Constraint[],
    algebra: TypeAlgebra,
    options: {
      mode: 'auto' | 'loopy' | 'exact';
    }
  ) {
    this.factors = constraints.map(compileConstraint);

    this.buildEdges();
    this.initializeMessages();

    this.components = findComponents();
    this.schedule = buildSchedule();
  }
}

interface TypeAlgebra {
  one(): Weight;
  zero(): Weight;

  prior(): Weight;
  int(): Weight;

  mul(a: Weight, b: Weight): Weight;

  // A = B -> C
  arrow(args: Weight, ret: Weight): Weight;
  left(fn: Weight, ret: Weight): Weight;
  right(fn: Weight, args: Weight): Weight;

  // A = B -> B
  diagonalArrow(x: Weight): Weight;
  diagonalArg(fn: Weight): Weight;

  eval(w: Weight, t: GroundType): number;
  total(w: Weight): number;

  support(w: Weight): Support;
}
