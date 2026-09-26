
Algebraic types consist of:
1. *Function* type with `fn name: type -> type` or `type -> type`
2. *Tagged union* type with `union` operator applied to record (for names variants) or tuple (for indexed variants)
3. *Tuple* types with `type, ...`
4. *Record* types with `label: type, ...`
6. *Unit* type with `()`. A record without any fields
7. *Void* type with `void = union ()`. A union without any variants

Operators:
1. *Join* tuples and records, or extend unions `...tuple1, ...tuple2`
2. *Index* tuples or unions `a[k]` or `a.label` is the type of an element at given index. Can "lower" record/tuple into union if the key spans multiple entries.

Relations:
1. `a[k] = void` if `k` is not a label or index present on `a`
2. `a[union k] = union a[k.n]`


Subtyping relation `<=` is defined:

1. `a <= b` if `a[k] <= b[k]` for all `k: keyof a or keyof b`, where `a` and `b` are tuples or records
2. `union a <= union b` if `a[k] <= b[k]` for all `k: keyof a and keyof b`

https://www.reddit.com/r/ProgrammingLanguages/s/1D3rV7YQVo

GADT
https://youtu.be/Mvam_zaOlu4?si=iu6onczgsiMCRHfG

Allows to write parametrized ADT, like `Expr<T>` for expression that return `T` for example. Since now the type is generic, the variants (aka constructors) should either specify concrete type for its parameter, or be generic themselves. 
For example variant `StringExpr` should be specifically of type `Expr<string>` and not any other instance. 
And for composite nodes like `Add(left, right)` we may write a generic variant that enforces the types to be the same, for example `Add<T>(left: Expr<T>, right: Expr<T>): Expr<T>`