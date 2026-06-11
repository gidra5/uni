We can define circuits as a graph of nodes and transistor edges.

The basic building blocks are:
1. unit signal `1`
2. nominal signal/wire `signal x`
3. transistor/pipe `x -e> y`
4. block decl `f { x -e> y }`
5. block use `x -> f -> y`
6. block recursion `f { x -> f -> y }`
7. buses `(x, y) -> (g, h)`
8. higher order signal store `*x -> y`
9. higher order signal read `&x -> y`
10. higher order signal pipe `x -> &y`

The first 3 are enough to define any circuit, but to be able to express any computation finitely we need to add recursive blocks as a means of lazy infinite expansion.
The buses are simply a syntax sugar for a tuple of signals.
The higher order signals allow for dynamic circuit graphs.

Block can be recursive, but not necessarily first-class/higher order entity

The unit signal can be used as a source/sink.

The computation over wires is defined by the following rules:
1. starting from the source, propagate the signal across the graph
   1. Define a state `s` as a set of wires with a signal or its absence
   2. Define a propagation `p` as a step process
      1. for every pipe `x -e> y` in the graph
      2. look for a state `sx` and `se` of wires `x` and `e`
      3. if `se` is present, then `sy = sx`
      4. if `se` is absent, then `sy = 0`
2. repeat until the graph is stable/saturated. 
3. Meaning we reached a fixed point `s=p(s)` or a loop `s=p^n(s)` for a finite `n`.

We can generalize this to arbitrary data flowing through the graph by extending set of signal values to be some set `X`.

We can type each wire by considering what signal values can possibly flow through it, defined as a subset `T` of `X`. At any point in computation the value `sx` of the wire `x` must be in `T`.


[5/26/2026 10:45 PM] Roman Храновський: Lets make it a bit more concrete. First lets say we can declare a signal with some name:
signal x
We can store signals with [x] -> y or set into stored signal with x -> [y]
Or we can pipe one signal into another with simply x -> y

And then we can abstract over blocks with block x { y; z }. The x is the input signal, and z is the output. We can apply a signal to it through piping and the result is another signal that uses the output as the source. We can also store it as a signal as well.

We could treat blocks with no input as source and with no output as sinks.
[5/26/2026 11:13 PM] Roman Храновський: Lets consider this. First lets say we can declare a signal with some name:
signal x

We can pipe one signal into another with simply x -> y

And then we can abstract over blocks with block { x -> y }. The x is the input signal, and y is the output. Since they are free, they are considered an interface. We can apply a signal to it through piping and the result is another signal that uses the output as the source.

Blocks can be higher order like this:
block f { block g { x -> f -> g -> y } }

The outer block accepts block f and returns another block. This block accepts block g, and then pipes inputs x through f and g into y.

We also have primitive signal 1, that acts as a source or sink depending on position.

We can store signal/block with &x -> y and read with x -> *y. These references are evaluated at event-time, and not "hardwired" explicitly.

With higher order blocks we can represent booleans with church like encoding

For digital circuit like representation, we need a gate
A gate is an operator that allows signal to be piped only if an enable signal is present, written like this x -en-> y

With this we can use dual-signal representation for booleans:
true = (t, f)
false = (f, t)
1->t

Where (x,y) represents a bus with two signals x and y

If we want to entirely rely on signal presence/absence to represent booleans, we need also reverse gate, that would block if enable signal is present, written like this x -!en-> y
[5/27/2026 1:14 AM] Roman Храновський: A small step semantics is a queue of unit propagations.
Initially we discover all pipes that send unit to some signal, then run a loop to propagate it to everywhere, where there is a read of that signal. That will make new pipes available for propagation, and we run the loop until everything settles.
[5/27/2026 1:26 AM] Roman Храновський: The blocks can be recursive and lazy, which means we can represent unbounded evaluation.
[5/27/2026 1:34 AM] Roman Храновський: The absolute minimum is kind of this:
1
x -e-> y
block

Where block can be recursive, but not necessarily first-class/higher order entity

[5/25/2026 9:42 PM] Roman Храновський: 1. Signals - the io of the circuit
2. Memo - a fixed point block with nesting and ownership.
3. Multiplexer - a switch case

Are these 3 pieces turing complete?
[5/25/2026 10:09 PM] Roman Храновський: Lets make it a bit more concrete. First lets say we can declare a signal with some name:
signal x
It can hold values from some set, like for example set of booleans (true, false), which are set like this true -> x
We can also store signals with [x] -> y or set into stored signal with x -> [y]

We can combine signals with multiplexer:
x -> mux { value => y }
Where x and y are signals

And finally we can compute fixed points of some set of signals:
fix x, y { x -> y; y -> x } -> z
Where x and y are signals over which fixed point is computed. The block describes what are the next values for these signals
[5/25/2026 11:44 PM] Roman Храновський: fix set, d {
signal state
set -> mux {
true => d
false => state
} -> state
} -> x
[5/25/2026 11:48 PM] Roman Храновський: Pair 
fix get { get -> mux { true => x; false => y } }