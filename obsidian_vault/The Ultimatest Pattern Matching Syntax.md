So, uh, patterns, am i right? They are often highlighted as an advanced feature brought from functional programming. Some of them are even extending the idea further, like rust or elixir, and kind of js recently (links). But is it the end? Can we go further? What it absolute maximum we can get from them? If you wondered that just like me, boy do i have a story for you. And you might find something even more interesting in the process...

# The base language
Lets start with the base language we are going to add patterns to and play with. Its quite simple. 
We have three kinds of values:
1. Primitive - Boolean, number, string
2. Record `record { ... }` (and tuples `(1, 2)` as tagless records)
3. Function/lambda `fn x { ... }`

And a few niceties like:
1. Code blocks/scopes `{ ... }`
2. Let declarations `let x = ...`
3. If statements/expressions `if ... { ... } else { ... }` (else is optional)
4. Assignments `x = ...`
5. Field access `x.y`
6. Sequencing `x; y; z`. Implied when newlines are used.

Thats it. It's not radically complex, but it has most of the things that interact with patterns in some more or less direct way
It actually can do practically all the relevant things for you, so it is quite expressive. Besides, lambdas alone make it turing complete.

Here is what it looks like:
```
let records = record { x: 1, y: 2 }
let primitives = record { bool: true, bool2: false, int: 1, float: 2.3, str: "hello" }
let functions = fn x { x + 1 }

let scopes = { x := 1; y := 2; x + y }

primitives.bool = false

if primitives.bool {
  primitives.bool2 = true
} else {
  primitives.bool2 = false
}
```

I'm using the syntax I invented for my language, which is hopefully feels familiar enough to you.

To this basic language we can add patterns - a kind of binding that automatically breaks down composite values like records. And in its simplest form thats it, a deconstruction syntax sugar:
```
composite := record { x: 1, y: 2 }
...
record { x, y } := composite
```

But at that point we already can see key feature of patterns - they can fail if the actual value does not include necessary fields required by the pattern. Because if we cant find a value for that binding, we cant really do anything else.

# The tragedy
Before we actually start I want tell you a little story that will motivate any changes we do to this basic premise.

What is it that makes us want to expand on this simple features? When you look through a few mainstream languages, you may find a lot of commonalities in how community reacts to patterns and pattern matching. 

First you are alienated by this new unfamiliar tool. You don't really understand what it does, and what it gives you in return. Most of the coworkers will not be able to read it, forget about using it. But you try it in your free time on some pet projects, little by little.
If you use it for long enough, you start understanding it better and find yourself using them more and more. If you get really excited about them, you may even try to use them literally *everywhere*. 

Declaring multiple variables? Lets do it in a single statement with a pattern. Switch statements? Slap a pattern on that bad boy and express each case much more clearly. If statements? They are just poor man's switches. Functions? Just throw everything in a single parameter with whatever structure you want. It feels great.

You run the compiler or interpreter and... you get an error. The syntax is unsupported. You cant use patterns in that place. Matches in switch statements are much more barebones than you expected. And the declarations you wrote cant be typed nicely.

Your intuition failed you.

That is the point when you hit the wall of this feature. You found some quirks in its semantics and places where it doesn't work. 
Yet some of these places feel so beautiful, so natural and intuitive that you start feeling the itch to write a feature request for it, explaining every bit of detail about it and how it will improve the language.

But thats a story with a tragic end. The people actually developing and designing the language must think of every possibility how to will affect the language. The bigger it gets, the harder it is to add more. As much as your idea is beautiful, it may never get through the piles of other work people need to do to actually make it work. Now you are left with incomplete language and, if unfortunate enough, constant reminder of how it could've been better, unsatisfied by every second of using it...

*a single tear dropping down*

I may be overly dramatic, but thats how I feel with most of the mainstream languages. They are great, powerful, useful, performant, but always feel incomplete. And "pattern matching" can be replaced with many other features - lambdas, iterators, traits, generics, etc. When you use them long enough, you will go through this story once more. For me it is a major obstacle that keeps us from the realm of ideal, trivially maintainable code. From satisfaction from the code you write on a deeper level.

Yet I believe it can be solved once and for all with a little bit of guidance and a lot of patience.

# The language design principles

To solve this "language incompleteness" problem, I present you a few design principles that I followed during my thought process:
1. Semantic completeness - if there is some correspondence we find, it must be complete in both ways. For example we could treat matching failures as booleans. And that suggests that we may act on them as such as well. We could also interpret it in other ways, like instead of restricting allowed syntax, invent reasonable semantics for it. One notable thing it covers is binding duplication.
2. Turing completeness - the feature must be computationally rich to the point that it can replace the rest of the language. That is kind of a questionable premise, but bear with me. While that may be impractical and even create performance footguns for almost no reason, it will show us the boundaries of this kind of feature so we could be sure there is no point going further.
3. It should compose with everything else. So we could try inserting it anywhere, and anything can be used inside them as well.
4. If you see a choice - pick both. Usually both have their usecases, and they dont really conflict.

Basically, if we will eventually need to expand on this feature, we might as well think through it as much as possible, so that we have a clear blueprint for how it will interoperate with the rest of the language. It might even feel a bit overwhelming at first, but we don't have to implement everything at once, we can just leave things for later.

By following them you make sure that the intuition we've built for patterns always holds and that any problem, anywhere in the language could be solved in that way if you wish. And im not talking about if you should, thats the question you need to answer yourself, im here to just give you the tools you wish for.

# The implications
So, what do these principles imply in the case of patterns? Well, a lot.
Lets first identify some intuitions we have around patterns:
1. They mirror expression syntax, in particular constructors
2. They are used in match expression as conditions inspecting the structure, similar to how boolean expressions are used in ifs.
3. It compares values from the pattern with whatever it finds in the matchee and decides the success that way.
4. Short circuiting is applicable - we may do only part of comparisons to see that the pattern doesnt match.

That is basically our roadmap for what to think through for now. Later on we will find even more such breadcrumbs to feed our fantasy.
We'll need to consider every combination of principle-intuition and think of what they imply. The answer may not be unique, may overlap with others or may not even make sense (at least not without some out-of-the-box thinking), but it will surface the possibilities that there are.

The 1. point together with semantic completeness imply that ideally we would want all valid expressions be meaningful as patterns as well.
The 2. point would imply that the patterns should have a meaningful interpretation for boolean operations.
The 3. point would imply that any pattern we write will follow this logic, without exceptions. If we find some pathological cases, we better find plausible semantics then abandon it and forbid.


# The match operator

It is worth a while to think about how could we decompose the pattern matching. Since it is actually not a trivial operation, but a combination of several. We may decouple the matching result and actual binding into separate operations and consider how it works in different contexts.

The matching result consists of the success flag and a list of matched values with corresponding names they should be bound to. This gives us practically all the information we could get by pattern matching. 

Now lets go through the different constructs we have in our base language:
1. Declarations
2. If expressions
3. Functions
4. Assignments

# boolean semantics

we can combine patterns with boolean operators, the classic "and", "or" and "not":
1. The "and" operator is quite obvious - both patterns must match. The bindings should coincide as well, otherwise the patterns may disagree which values should be bound. You could even use short-circuiting on it, which would reduce it to an if expression basically. Then it would make sense to have variables bound in the first pattern to be visible as "values" in the second one.
2. The "not" is also not too understand - the pattern must *not* match. Although it is not so obvious what should we do with the bindings made under it. But there is an answer, that Ill show later.
3. You may think the "or" is even more complex, since the binding semantics is even more confusing to think about in this case. But actually no, we may apply de-morgan's law and express it in terms of "and" and "not". That would also reinforce boolean semantics.and reduce the problem to figuring out the semantics of the other two operators.

So then what should we do with "not" bindings? Its actually quite simple - bind these values wherever the pattern does not match, where we *know* the original pattern do not match. And, what a coincidence, we have exactly the construct for that - an if expression!

Here is how it looks:
```
let x = 1
if x is not a {
  // unreachable
} else {
  // a = 1 here
}

let y = record { b: 2 }
if y is record { a, not b } {
  // only a is visible here
} else {
  // only b is visible here
}

let y = record { b: (a, c) }
if y is record { a, b: not (b, not c) } {
  // only a and c (since it is under double negation effectively) are visible here
} else {
  // only b is visible here since it is under single negation
}

let y = record { b }
if y is record { a } or record { b } {
  // neither are visible
} else {
  // both a and b are visible
}

let y = record { a, b }
if y is record { a, b } or record { b, c } {
  // only  b is visible
} else {
  // all of a, b, c are visible
}
```

It certainly feels quite natural, but it introduces not as obvious scoping for the bindings, and in something more complex it might be hard to determine what is even bound in the end. So we could say they are just "available" to be bound in the else branch, and dont do it implicitly.

# repetitions

we might have expressions that repeatedly use the same name, but what about patterns? A natural idea is to force value in both positions be equal (link to elixir). 

Here we already start seeing some interesting and not so obvious things.
It took me quite a while to figure out how they would work in tandem with negation. And as a result we might actually loose the ability to short-circuit on partial matching.

For example consider `(not a, a)`, `(not a, not a, a)`, `(not a, a, 3)` and `(not (a, a), a)`.
The first one is not that complex to understand intuitively, the two values should be different and thats it. But much harder to reason what is actually bound where:
1. In positive case, a is bound to the first value, since binds under not are only visible in else branch.
2. In else branch we will have both fields equal so it actually does not matter which one is bound to a.

But note that `not a` will never match in positive case, which would suggest that we can already short circuit on it and go straight to the else branch. Yet this is not the correct behavior if we consider our intuition I described earlier. Intuitively the else branch should execute only when *both* fields are exactly equal, not unconditionally always.

So that means if we want to preserve short-circuiting optimization, we need to restrict the "not" usage somehow. Or abandon it altogether if we see the `not` anywhere.

The second and third add some wrinkles to our reasoning. Now else branch may be entered when the positions are not equal, but only the first one is negated, so it is preferred for the else branch binding. Or it may fail and we have disagreement on the binding, in which case we just cant bind the value after all, unless we purposefully rely on the evaluation order to resolve which value takes precedence. This kind of coherence in bindings might be preferable, to allow "equational reasoning" or something. Personally, I'm ok with relying on eval order, if it is obvious, like left to right always.

The last one is a bit more tricky, although it does not really expose any new semantics.
1. not inner pattern matches => a bound to some value. outside not it shouldn't match other bindings
2. not inner pattern does not match => both values are different already, so whatever value could've been bound to a outside doesn't matter, nothing to compare.

Either way, once we introduce negation and equality on repetition, we must check the whole pattern when there is a not somewhere. Otherwise we may miss another match in the end that could've changed the result.

# paths
What about repeated fields accesses? How do we manage them? Simple - just make sure we construct a record with the matched values, where we could access these values with the same field access path.

# unification

At some point you may realize that it is awfully similar to unification (link).

# first class patterns

That highlights existential-like behavior, which hints on how we would type them if thew were first class values. But i'm getting ahead of myself.

# declarations

One more thing to think about - what do we do with declarations if the pattern didnt match? Now, actually, we cant do much. The declaration is supposed to introduce a binding unconditionally, but if we dont have a value to bind, we wont be able to introduce it properly. So the pattern must always match, otherwise it is an error. But what if you are fine with the value being optional? Then we may soften this restriction so that the value is merely "like" the pattern we bind with. The names under "like" patterns can bind to optional/nullable values in case the is no match.

# modifiers

mut/const. applies to anything inside and can be applied to an subpattern, not just the whole as it is usually. 

# Assignments

Uhh, i think I forgot something... Oh, right, we also need to think about assignments.
Well, its simple as well - just treat every binding as an assignment and thats it.

#
another principle - exhaust possibilities of what you could possibly want to do. I didnt include it initially, because it is too unclear how to evaluate it. How can you be sure that you covered all reasonable cases? idk

# Conclusion

For me, the best conclusion from this are the design principles and how to use them. They really make designing a language a lot more fun, since there are a lot of things you can expand on in that way. It's what made me almost obsessed with thinking though all kinds of features in my language, many of which don't really have any clear syntax, just the semantics it would need to fill in. I really need to find some time to play with them in a more direct way...

Anyway, I hope it was as interesting to you as it was fun for me.
