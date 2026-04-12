import { it, beforeEach, describe, expect } from 'vitest';
import { parseTokens } from '../src/tokens.ts';
import { parseScript } from '../src/parser.ts';
import { Injectable, register } from '../src/injector.ts';
import { FileMap } from 'codespan-napi';
import { Tree } from '../src/ast.ts';

beforeEach(() => {
  register(Injectable.FileMap, new FileMap());
  register(Injectable.ASTNodeNextId, 0);
  register(Injectable.ASTNodePrecedenceMap, new Map());
  register(Injectable.ASTNodePositionMap, new Map());
});

const testCase = (input: string) => {
  const tokens = parseTokens(input);
  const ast = parseScript(tokens);

  expect(clearIds(ast)).toMatchSnapshot();

  function clearIds(ast: Tree) {
    if (ast.children.length > 0) {
      ast.children.forEach(clearIds);
    }
    delete (ast as any).id;
    return ast;
  }
};

const testCaseExpected = (input: string, expected: Tree) => {
  const tokens = parseTokens(input);
  const ast = parseScript(tokens);

  expect(clearIds(ast)).toEqual(expected);

  function clearIds(ast: Tree) {
    if (ast.children.length > 0) {
      ast.children.forEach(clearIds);
    }
    delete (ast as any).id;
    return ast;
  }
};

describe('advent of code 1 single file', () => {
  it('variable', () =>
    testCase(`
      // https://adventofcode.com/2023/day/1

      /* take first and last digit on line, concat into two-digit number
        * and sum all numbers in document
        */
      document := "
        1abc2
        pqr3stu8vwx
        a1b2c3d4e5f
        treb7uchet
      "
    `));

  it('split lines', () =>
    testCase(`
          lines := {
            lines := split document "\\n"
            lines = map lines (replace "\\w+" "")
            lines = filter lines line -> line != ""
          }
      `));

  it('parse numbers', () =>
    testCase(`
        numbers := flat_map lines fn line {
          digits := ()
  
          while line != "" {
            if match "\d" (char_at line 0) {
              digit := number(char_at line 0)
              if !digits[0]: digits[0] = digit
              digits[1] = digit
            }
            (_, ...line) = line
          }
  
          digits[0], digits[1] * 10
        }
      `));

  it('fn multiple args', () => testCase(`fn acc, item -> ()`));

  it('flat map list reducer', () =>
    testCase(`fn acc, item -> (...acc, ...mapper item)`));

  it('flat map list impl', () =>
    testCase(`
        flat_map := fn list, mapper {
          reduce list (fn acc, item -> (...acc, ...mapper item)) (fn first, second -> (...first, ...second)) ()
        }
      `));

  it('reduce list', () =>
    testCase(`
        reduce := fn list, reducer, merge, initial {
          len := length list
          if len == 0: return initial
        
          midpoint := floor(len / 2)
          item := list[midpoint]
          first, second := all(
            | (reduce slice(list, 0, midpoint) reducer merge initial)
            | (reduce slice(list, midpoint + 1) reducer merge initial)
          )
        
          merge (reducer first item) second
        }
      `));
});

/* one test per example of a language construct  */

describe('comments', () => {
  it('comment', () => testCase(`// comment\n123`));

  it('comment block', () => testCase(`/* comment block */123`));
});

describe('expressions', () => {
  describe('values', () => {
    it('integer', () => testCase(`123`));
    it('float', () => testCase(`123.456`));
    it('string', () => testCase(`"string"`));
    it('string template', () =>
      testCaseExpected(`"string \\(1) string"`, {
        type: 'script',
        data: {},
        children: [
          {
            type: 'template',
            data: {},
            children: [
              { type: 'string', data: { value: 'string ' }, children: [] },
              { type: 'number', data: { value: 1 }, children: [] },
              { type: 'string', data: { value: ' string' }, children: [] },
            ],
          },
        ],
      })
    );
    it('multiline string', () =>
      testCaseExpected(
        `"""
        hello
        world"""`,
        {
          type: 'script',
          data: {},
          children: [
            {
              type: 'string',
              data: { value: 'hello\nworld' },
              children: [],
            },
          ],
        }
      ));
    it('multiline string template', () =>
      testCaseExpected(
        `"""
        hello \\(1)
        world"""`,
        {
          type: 'script',
          data: {},
          children: [
            {
              type: 'template',
              data: {},
              children: [
                { type: 'string', data: { value: 'hello ' }, children: [] },
                { type: 'number', data: { value: 1 }, children: [] },
                { type: 'string', data: { value: '\nworld' }, children: [] },
              ],
            },
          ],
        }
      ));
  });

  describe('arithmetics', () => {
    it('order of application', () => testCase(`1 + 2^-3 * 4 - 5 / 6 % 7`));
    it('-(a+b)', () => testCase(`-(a+b)`));

    it('complex', () =>
      testCase(
        `(2^2-5+7)-(-i)+ (j)/0 - 1*(1*f)+(27-x )/q + send(-(2+7)/A,j, i, 127.0 ) + 1/1`
      ));
  });

  describe('boolean expressions', () => {
    it('not', () => testCase(`!123`));
    it('"and", "or" and "not" associativity', () =>
      testCase(`a and b and c or d or !e and f and g or not h or i`));
    it('in operator', () => testCase(`$key in x and y`));
  });

  describe('function expressions', () => {
    it('function block body', () => testCase(`fn x, y { x + y }`));
    it('function multiple params', () => testCase(`fn x, y -> x + y`));
    it('fn no parameters', () => testCase(`fn -> 123`));
    it('fn no parameters block', () => testCase(`fn { 123 }`));
    it('arrow function', () => testCase(`x -> x`));
    it('arrow function with parameter type', () =>
      testCaseExpected(`x: number -> x`, {
        type: 'script',
        data: {},
        children: [
          {
            type: 'func',
            data: {},
            children: [
              {
                type: ':',
                data: {},
                children: [
                  { type: 'name', data: { value: 'x' }, children: [] },
                  { type: 'name', data: { value: 'number' }, children: [] },
                ],
              },
              { type: 'name', data: { value: 'x' }, children: [] },
            ],
          },
        ],
      })
    );
    it('fn increment', () => testCase(`fn -> line_handled_count++`));
    it('function with return type', () =>
      testCaseExpected(`fn x, y -> number { x + y }`, {
        type: 'script',
        data: {},
        children: [
          {
            type: 'func',
            data: { isTopFunction: true },
            children: [
              {
                type: ',',
                data: {},
                children: [
                  { type: 'name', data: { value: 'x' }, children: [] },
                  { type: 'name', data: { value: 'y' }, children: [] },
                ],
              },
              { type: 'name', data: { value: 'number' }, children: [] },
              {
                type: 'add',
                data: {},
                children: [
                  { type: 'name', data: { value: 'x' }, children: [] },
                  { type: 'name', data: { value: 'y' }, children: [] },
                ],
              },
            ],
          },
        ],
      })
    );
    it(
      'function with parameter types',
      () =>
        testCaseExpected(`fn (x: number, y: string) -> number { x + y }`, {
          type: 'script',
          data: {},
          children: [
            {
              type: 'func',
              data: { isTopFunction: true },
              children: [
                {
                  type: 'parens',
                  data: {},
                  children: [
                    {
                      type: ',',
                      data: {},
                      children: [
                        {
                          type: ':',
                          data: {},
                          children: [
                            {
                              type: 'name',
                              data: { value: 'x' },
                              children: [],
                            },
                            {
                              type: 'name',
                              data: { value: 'number' },
                              children: [],
                            },
                          ],
                        },
                        {
                          type: ':',
                          data: {},
                          children: [
                            {
                              type: 'name',
                              data: { value: 'y' },
                              children: [],
                            },
                            {
                              type: 'name',
                              data: { value: 'string' },
                              children: [],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
                { type: 'name', data: { value: 'number' }, children: [] },
                {
                  type: 'add',
                  data: {},
                  children: [
                    { type: 'name', data: { value: 'x' }, children: [] },
                    { type: 'name', data: { value: 'y' }, children: [] },
                  ],
                },
              ],
            },
          ],
        })
    );
    it.todo('function with placeholder arg', () => testCase(`_ -> #0`));
    it.todo('function with no arg', () => testCase(`fn -> #0`));
    it.todo('function with shadowed name access', () =>
      testCase(`fn a -> fn a -> #a`)
    );
    it.todo(
      'function with deep shadowed name access',
      () => testCase(`fn a -> fn a -> fn a -> ##a`)
    );
    it.todo(
      'function with named params from local scope expression',
      () => testCase(`%x + %y / %x`)
    );

    describe('application', () => {
      it('function call', () => testCase(`f x`));
      it('function call multiple args', () => testCase(`f x y`));
      it('function call param with field', () => testCase(`f x.y`));
      it('send((1+2), 3)', () => testCase(`send((1+2), 3)`));
      it('send(2, 3)', () => testCase(`send(2, 3)`));
      it('(send)(2, 3)', () => testCase(`(send)(2, 3)`));
      it('(send 1)(2, 3)', () => testCase(`(send 1)(2, 3)`));
      it('(send 1 2)(2, 3)', () => testCase(`(send 1 2)(2, 3)`));
      it('send 1 + 2', () => testCase(`send 1 + 2`));
      it('a + send (2, 3)', () => testCase(`a + send (2, 3)`));
      it('send a (2, 3)', () => testCase(`send a (2, 3)`));
      it('send 1 (2, 3)', () => testCase(`send 1 (2, 3)`));
      it('a + send 1 + 2', () => testCase(`a + send 1 + 2`));
      it('methods chaining', () => testCase(`math.floor(1).multiply(2)`));
      it('function as last arg', () =>
        testCase(`open "file" file -> write file "yolo"`));
      it('block as last arg', () =>
        testCase(`open "file" { write "yolo" }`)
      );
      it('pipe', () => testCase(`1 |> fn x { x + 1 } |> fn y { y * 2 }`));
    });

    describe('delimited application', () => {
      it('delimited args', () => testCase(`f(x, y)`));
      it('named args', () => testCase(`f(x: 1, 3, y: 2)`));
      it('placeholder arg', () => testCase(`f(_, y)`));
      it('placeholder args', () => testCase(`f(_, y, _)`));
      it('spread args', () => testCase(`f(...x, y)`));
    });

    describe('function forms', () => {
      it('immediate form', () => testCase(`fn: x; y`));
      it('block form', () => testCase(`fn { x }`));
      it('rest form', () => testCase(`fn -> x; y`));
    });
  });

  describe('pattern matching', () => {
    it('match', () => testCase(`match a { 1 -> 2; 2 -> 3; _ -> 4 }`));

    it('in function parameters', () => testCase(`(x, y) -> x + y`));
    it('declare record pattern', () => testCase(`{ a, b } := handlers`));
    it("with 'is' operator", () => testCase(`x is (a, b)`));
    it('with placeholder', () => testCase(`x is (_, b)`));
    it('with pin', () => testCase(`x is (^a, b)`));
    it('with pin expression', () => testCase(`x is (^(a + b), b)`));
    it('with constant value', () => testCase(`x is (1, b)`));
    it('with rest value', () => testCase(`x is (a, ...b)`));
    it('with rest value first', () => testCase(`x is (...b, a)`));
    it('with record pattern', () => testCase(`x is { a, b }`));
    it('with record pattern rename', () => testCase(`x is { a: c, b }`));
    it('with record pattern bind', () =>
      testCase(`x is { a @ c, b }`)
    );
    it('with record pattern key', () => testCase(`x is { [a + b]: c, b }`));
    it('with record pattern key bind', () =>
      testCase(`x is { [a + b] @ c, b }`)
    );
    it('with record pattern nested', () => testCase(`x is { a: (c, d), b }`));
    it('with record pattern nested bind', () =>
      testCase(`x is { a @ (c, d), b }`)
    );
    it('with default value', () => testCase(`x is (b = 4, a)`));
    it('with default value second', () => testCase(`x is (a, b = 4)`));
    it('with default value parens', () => testCase(`x is ((b = 4), a)`));
    it('with record default value', () => testCase(`x is { b = 4, a }`));
    it('with rename', () => testCase(`x is (a @ b, c)`));
    it('with name for match', () => testCase(`x is ((a, b) @ c)`));
    it('with like pattern', () => testCase(`x is like { a, b }`));
    it('with strict pattern', () => testCase(`x is like (a, strict { b })`));

    it('binding visible in scope where it is true', () =>
      testCase(`x is (a, b) and a == b + 1`));
    it.todo('with nested value', () => testCase(`x is a.b and a.b == x`));
    it.todo(
      'with merging nested value',
      () => testCase(`x is (a.b and a.c) and a.b == x and a.c == x`)
    );
    it.todo('with dynamically nested value', () =>
      testCase(`x is a[b] and a[b] == x`)
    );
    it.todo('with dynamic name', () => testCase(`x is [$a] and [$a] == x`));
    it.todo('with matcher', () => testCase(`x is some(a)`));
    it.todo('with parens matcher', () => testCase(`x is (some a)`));
    it.todo('tuple pattern with type', () => testCase(`x is (a: number, b)`));
    it.todo('record pattern with type', () =>
      testCase(`x is { a: number, b }`)
    );
    it.todo('value is of type', () => testCase(`x is type number`));
  });

  describe('structured programming', () => {
    it('complex 1', () =>
      testCase(`
        y := {
          x := 25
          loop if x < 0: break x else {
            y := x
            x = x - 1
            if y == 19: continue 69
            y
          }
        }
      `));

    it('if-then', () => testCase(`if true: 123`));
    it('if-then-else', () => testCase(`if true: 123 else 456`));
    it('if-then-elseif-then-else', () =>
      testCase(`if true: 123 else if false: 789 else 456`));
    it('sequence', () => testCase(`123; 234; 345; 456`));
    it('block sequence', () => testCase(`{ 123; 234; 345; 456 }`));
    it('parens sequence', () => testCase(`(123; 234; 345; 456)`));
    it('block', () => testCase(`{ 123 }`));
    it('for loop', () => testCase(`for x in (1, 2, 3): x`));
    it('while loop', () => testCase(`while true: 123`));
    it('loop', () => testCase(`loop 123`));
    it('loop scope', () => testCase(`loop { x }`));
    it('labeled expression', () => testCase(`label::123`));
    it('semicolon at the end', () => testCase(`1;`));
    it('increment', () => testCase(`++x`));
    it('post increment', () => testCase(`x++`));

    describe('statement forms', () => {
      it('immediate form', () => testCase(`if true: 123; 456`));
      it('block form', () => testCase(`if true { 123 }`));
      it('rest form', () => testCase(`if true -> 123; 456`));
    });
  });

  describe('concurrent programming', () => {
    it('channel send', () => testCase(`c <- 123`));
    it('channel receive', () => testCase(`<- c`));
    it('channel try send', () => testCase(`c <-? 123`));
    it('channel try receive', () => testCase(`<-? c`));
    it('try receive with assignment', () => testCase(`status := <-?numbers`));
    it('superposition (multiset product) value', () =>
      testCaseExpected(`123 & 456`, {
        type: 'script',
        data: {},
        children: [
          {
            type: 'superposition',
            data: {},
            children: [
              { type: 'number', data: { value: 123 }, children: [] },
              { type: 'number', data: { value: 456 }, children: [] },
            ],
          },
        ],
      })
    );
    it('parallel value', () => testCase(`123 | 456`));
    it('prefix parallel with code after', () =>
      testCase(`| { };numbers := channel()`));
    it('parallel with channels', () => testCase(`c <- 123 | <- c`));
    it.todo('sum of channels', () => testCase(`c1 + c2`));
    it('async', () => testCase(`async f x`));
    it('async index', () => testCase(`async f.a`));
    it('await async', () => testCase(`await async f x`));
    it('await', () => testCase(`await x + 1`));
  });

  describe('data structures', () => {
    it('unit', () => testCase(`()`));
    it('tuple', () => testCase(`list, reducer, merge, initial`));
    it('record single', () => testCase(`a: 1`));
    it('record', () => testCase(`a: 1, b: 2`));
    it('record single ts syntax', () => testCase(`record { a: 1 }`));
    it('record ts syntax', () => testCase(`record { a: 1, b: 2 }`));
    it('record dynamic', () => testCase(`record { ["a"]: 1, b: 2 }`));
    it('tuple with single item (atom)', () => testCase(`($a,)`));
    it('(-(2+7)/A,j, i, 127.0 )', () => testCase(`(-(2+7)/A,j, i, 127.0 )`));
    it('atom (global symbol)', () => testCase(`$atom`));
    it('dictionary', () => testCase(`[1]: 2, [3]: 4`));
    it('map without braces', () => testCase(`1+2: 3, 4+5: 6`));
    it('period operator', () => testCase(`math.floor`));
    it('index', () => testCase(`x[0]`));
    it('field assignment', () => testCase(`x.y = 123`));
    it('field assignment dynamic', () => testCase(`x[y] = 123`));
  });

  describe('effect handlers', () => {
    it('inject', () => testCase(`inject record { a: 1, b: 2 } { 1 }`));
    it('mask', () => testCase(`mask $a, $b { 1 }`));
    it('without', () => testCase(`without $a, $b { 1 }`));
    it('without empty parens', () => testCase(`without () {}`));
    it('complex', () =>
      testCase(`
        inject record { a: 1, b: 2 } {
          { a, b } := handlers
          inject record { a: a+1, b: b+2 } {
            mask $a {
              without $b {
                { a } := handlers
                a + 1
              }
            }
          }  
        }
      `));
  });
});

describe('programs', () => {
  it('import', () => testCase(`import "a" as b`));
  it.todo('import dependency', () => testCase(`import "depName"`));
  it.todo('import project absolute', () =>
    testCase(`import "/path/to/folder"`)
  );
  it.todo('import project relative', () =>
    testCase(`import "./relative/path/to/folder"`)
  );
  it.todo('import project root', () => testCase(`import "/"`));
  it.todo('import project file', () =>
    testCase(`import "/path/to/file.extension"`)
  );
  it.todo(
    'import project relative complex',
    () => testCase(`import "../relative/.././path/to/folder"`)
  );

  describe('script', () => {
    it('dynamic import', () => testCase(`b := import "a"`));
    it('dynamic async import', () => testCase(`b := async import "a"`));
  });

  describe('module', () => {
    it('export declaration', () => testCase(`export x := 123`));
    it('export default', () => testCase(`export fn args -> 1`));
  });
});

describe('newline handling', () => {
  it('for loop newline', () => testCase(`for x in 1, 2, 3:\n x`));
  it('parallel parens', () => testCase(`(\n| 1\n| 2\n)`));
  it('parallel', () => testCase(`| 1\n| 2`));
  it('chaining', () => testCase(`a\n.b`));
  it('parens', () => testCase(`(\n1 +\n2\n+ 3\n)`));
  it('no parens', () => testCase(`1 +\n2\n+ 3`));
  it('prefix', () => testCase(`!\na`));
  it('infix-prefix', () => testCase(`b :=\n !\na`));
  it('infix-infix', () => testCase(`b +\nc +\nd`));
  it('if else separate lines', () => testCase(`if a:\n 1\n else\n 2`));
  it('if-then newline', () => testCase(`if true:\n 123`));
  it('if-then newline-else', () => testCase(`if true:\n 123 else 456`));
  it('if-then newline-else newline', () =>
    testCase(`if true:\n 123 else\n 456`));
  it('if-then post newline', () => testCase(`if true: 123\nelse 456`));
  it('if-then post newline block', () => testCase(`if true { 123 }\nelse 456`));
  it('block newline in the middle', () => testCase(`{ a := 1\n b := 2 }`));
  it('block newline at the end', () => testCase(`{ a := 1\n b := 2\n }`));
  it('block newline at the beginning', () => testCase(`{\n a := 1\n b := 2 }`));
  it('block semicolon newline', () => testCase(`{ a := 1;\n b := 2 }`));
  it('block semicolon newline at the end', () =>
    testCase(`{ a := 1;\n b := 2;\n }`));
  it('newline at the end', () => testCase(`1\n`));
  it('semicolon-newline at the end', () => testCase(`1;\n`));
  it('empty match with newline', () => testCase(`match a { \n }`));
  // it.todo('application-newline-increment', () => testCase(`f a\n ++b`));
  it('pipe', () => testCase(`1 \n|> fn x { x + 1 } \n|> fn y { y * 2 }`));
});
