https://en.wikipedia.org/wiki/Automata_theory

they are defined as a tuple of:
1. a set of input symbols 
2. a set of output symbols
3. a set of states
4. a transition function `f` from state*input to state
5. an output function `g` from state*input to output

The computation rules are:
1. Set a sequence of input symbols `i` as input to the machine
2. set the initial state to some `s[0]`
3. Compute the next state `s[j+1] = f(s[j], i[j])`
4. Repeat step 3 until there is no more input or the state is final
5. Compute the output `o[j] = g(s[j], i[j])`

The different types of automata are defined by the combination of the following:
1. input
   1. Finite
   2. Infinite
   3. Tree
   4. Infinite tree
2. state
   1. Singleton
   2. Finite
   3. Infinite
   4. Stack
   5. Queue
   6. Tape
   7. Multiple stacks/queues/tapes
   8. multidimensional stacks/queues/tapes

They follow a hierarchy of expressiveness:
1. Finite automata (deterministic or not)
2. Pushdown automata (deterministic or not, with n stacks)
3. queue machine/Turing machines
4. BSS machines https://en.wikipedia.org/wiki/Blum%E2%80%93Shub%E2%80%93Smale_machine
5. Surreal BSS machines https://eprints.illc.uva.nl/id/eprint/1670/1/BSSGaleotti2019PrePrint.pdf