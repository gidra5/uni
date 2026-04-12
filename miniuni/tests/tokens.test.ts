import { parseToken, parseTokens, type Token } from '../src/tokens.js';
import { describe, expect } from 'vitest';
import { it, fc, test } from '../src/testing/fastCheck.js';
import { array, integer } from 'fast-check';

const anyStringArb = fc.string({ size: 'large', unit: 'binary' });
// const anyStringArb = fc.string();
const commentArb = anyStringArb.filter((s) => s.includes('\n'));
const blockCommentArb = anyStringArb.filter(
  (s) => s.includes('*/') || s.includes('/*')
);
const stringInsidesArb = anyStringArb.filter(
  (s) => !s.includes('\\') && !s.includes('"')
);

const stripPositionsDeep = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripPositionsDeep);
  if (value && typeof value === 'object') {
    const {
      start: _start,
      end: _end,
      ...rest
    } = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(rest)
        .map(([key, inner]) => [key, stripPositionsDeep(inner)] as const)
        .filter(([key, inner]) => {
          if (key !== 'position') return true;
          return !(
            inner &&
            typeof inner === 'object' &&
            !Array.isArray(inner) &&
            Object.keys(inner as Record<string, unknown>).length === 0
          );
        })
    );
  }

  return value;
};

test.prop([stringInsidesArb])('parseToken - string token', (value) => {
  const src = `"${value}"`;
  const startIndex = 0;
  const expectedToken = { type: 'string', src, value };
  const expectedIndex = value.length + 2;

  const [index, { start, end, ...token }] = parseToken(src, startIndex);

  expect(index).toBe(expectedIndex);
  expect(token).toEqual(expectedToken);
});

describe('parseToken - number token', () => {
  it.prop([fc.stringMatching(/^\d+\.\d+$/)])('float literals', (src) => {
    const startIndex = 0;
    const expectedToken = { type: 'number', src, value: Number(src) };
    const expectedIndex = src.length;

    const [index, { start, end, ...token }] = parseToken(src, startIndex);

    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });

  it.prop([fc.stringMatching(/^\d+$/)])('int literals', (src) => {
    const startIndex = 0;
    const expectedToken = { type: 'number', src, value: Number(src) };
    const expectedIndex = src.length;

    const [index, { start, end, ...token }] = parseToken(src, startIndex);

    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });

  it.prop([fc.stringMatching(/^\d+\.$/)])('trailing dot literals', (src) => {
    const startIndex = 0;
    const expectedToken = { type: 'number', src, value: Number(src + '0') };
    const expectedIndex = src.length;

    const [index, { start, end, ...token }] = parseToken(src, startIndex);

    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });

  it.prop([fc.stringMatching(/^\.\d+$/)])('prefix dot literals', (src) => {
    const startIndex = 0;
    const expectedToken = { type: 'number', src, value: Number('0' + src) };
    const expectedIndex = src.length;

    const [index, { start, end, ...token }] = parseToken(src, startIndex);

    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });

  it.prop([fc.stringMatching(/^\d[\d_]*\d$/)])(
    'int literals with spacers',
    (src) => {
      const startIndex = 0;
      const expectedToken = {
        type: 'number',
        src,
        value: Number(src.replace(/_/g, '')),
      };
      const expectedIndex = src.length;

      const [index, { start, end, ...token }] = parseToken(src, startIndex);

      expect(index).toBe(expectedIndex);
      expect(token).toEqual(expectedToken);
    }
  );

  it.prop([fc.stringMatching(/^\.\d[\d_]*\d$/)])(
    'float literals with spacers',
    (src) => {
      const startIndex = 0;
      const expectedToken = {
        type: 'number',
        src,
        value: Number(src.replace(/_/g, '')),
      };
      const expectedIndex = src.length;

      const [index, { start, end, ...token }] = parseToken(src, startIndex);

      expect(index).toBe(expectedIndex);
      expect(token).toEqual(expectedToken);
    }
  );

  it.prop([fc.stringMatching(/^0x[\da-fA-F][\da-fA-F_]*[\da-fA-F]$/)])(
    'hex literals with spacers',
    (src) => {
      const startIndex = 0;
      const expectedToken = {
        type: 'number',
        src,
        value: Number(src.replace(/_/g, '')),
      };
      const expectedIndex = src.length;

      const [index, { start, end, ...token }] = parseToken(src, startIndex);

      expect(index).toBe(expectedIndex);
      expect(token).toEqual(expectedToken);
    }
  );

  it.prop([fc.stringMatching(/^0o[0-7][0-7_]*[0-7]$/)])(
    'octal literals with spacers',
    (src) => {
      const startIndex = 0;
      const expectedToken = {
        type: 'number',
        src,
        value: Number(src.replace(/_/g, '')),
      };
      const expectedIndex = src.length;

      const [index, { start, end, ...token }] = parseToken(src, startIndex);

      expect(index).toBe(expectedIndex);
      expect(token).toEqual(expectedToken);
    }
  );

  it.prop([fc.stringMatching(/^0b[01][01_]*[01]$/)])(
    'binary literals with spacers',
    (src) => {
      const startIndex = 0;
      const expectedToken = {
        type: 'number',
        src,
        value: Number(src.replace(/_/g, '')),
      };
      const expectedIndex = src.length;

      const [index, { start, end, ...token }] = parseToken(src, startIndex);

      expect(index).toBe(expectedIndex);
      expect(token).toEqual(expectedToken);
    }
  );
});

describe('parseToken - identifier token', () => {
  it.prop([fc.stringMatching(/^[a-zA-Z]\w*$/)])('regular idents', (src) => {
    const startIndex = 0;
    const expectedToken = { type: 'identifier', src };
    const expectedIndex = src.length;

    const [index, { start, end, ...token }] = parseToken(src, startIndex);

    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });
  it.prop([fc.stringMatching(/^_+$/)])('placeholders', (src) => {
    const startIndex = 0;
    const expectedToken = { type: 'placeholder', src };
    const expectedIndex = src.length;

    const [index, { start, end, ...token }] = parseToken(src, startIndex);

    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });
});

describe('parseTokens - comments', () => {
  it.prop([fc.stringMatching(/[^\n]*/)])('single line comments', (comment) => {
    const src = `//${comment}\n`;
    const input = `${src}12412434`;
    const startIndex = 0;
    const expectedToken = { type: 'newline', src };
    const expectedIndex = src.length;

    const [index, { start, end, ...token }] = parseToken(input, startIndex);

    expect(start).toBe(0);
    expect(end).toBe(expectedIndex);
    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });
  it.prop([fc.string().map((s) => s.replace('*/', ''))])(
    'multi line comments',
    (comment) => {
      const src = `/*${comment}*/`;
      const input = `${src}_`;
      const startIndex = 0;
      const expectedToken = { type: 'placeholder', src: '_' };
      const expectedStart = src.length;
      const expectedIndex = src.length + 1;

      const [index, { start, end, ...token }] = parseToken(input, startIndex);

      expect(start).toBe(expectedStart);
      expect(end).toBe(expectedIndex);
      expect(index).toBe(expectedIndex);
      expect(token).toEqual(expectedToken);
    }
  );
  it.prop([
    fc.string().map((s) => s.replace('*/', '')),
    array(integer({ min: 0, max: 2 })),
  ])('multiple comments', (comment, parts) => {
    const src = [...parts, 0]
      .map((kind) => {
        if (kind === 0) return '\n';
        if (kind === 1) return `//${comment}\n`;
        return `/*${comment}*/`;
      })
      .join('');
    const input = `${src}_`;
    const startIndex = 0;

    let expectedIndex: number;
    let expectedStart: number;
    let expectedToken: Token;
    if (src.includes('\n')) {
      expectedToken = { type: 'newline', src };
      expectedStart = 0;
      expectedIndex = src.length;
    } else {
      expectedToken = { type: 'placeholder', src: '_' };
      expectedStart = src.length;
      expectedIndex = src.length + 1;
    }

    const [index, { start, end, ...token }] = parseToken(input, startIndex);

    expect(start).toBe(expectedStart);
    expect(end).toBe(expectedIndex);
    expect(index).toBe(expectedIndex);
    expect(token).toEqual(expectedToken);
  });
});

test('parseTokens', () => {
  const src = '42 "Hello" variable ((expr))';

  const tokens = parseTokens(src);

  expect(tokens).toMatchSnapshot();
});

test('parseTokens - string template', () => {
  const tokens = parseTokens(`"hello \\(1 + 2) world"`);

  expect(stripPositionsDeep(tokens)).toEqual([
    {
      type: 'template',
      src: `"hello \\(1 + 2) world"`,
      parts: [
        { type: 'string', value: 'hello ' },
        {
          type: 'expr',
          tokens: [
            { type: 'number', src: '1', value: 1 },
            { type: 'identifier', src: '+' },
            { type: 'number', src: '2', value: 2 },
          ],
        },
        { type: 'string', value: ' world' },
      ],
    },
  ]);
});

test('parseTokens - multiline string', () => {
  const src = `"""
    hello
    world"""`;
  const tokens = parseTokens(src);

  expect(stripPositionsDeep(tokens)).toEqual([
    {
      type: 'string',
      src,
      value: 'hello\nworld',
    },
  ]);
});

test('parseTokens - multiline string template', () => {
  const src = `"""
    hello \\(1 + 2)
    world"""`;
  const tokens = parseTokens(src);

  expect(stripPositionsDeep(tokens)).toEqual([
    {
      type: 'template',
      src,
      parts: [
        { type: 'string', value: 'hello ' },
        {
          type: 'expr',
          tokens: [
            { type: 'number', src: '1', value: 1 },
            { type: 'identifier', src: '+' },
            { type: 'number', src: '2', value: 2 },
          ],
        },
        { type: 'string', value: '\nworld' },
      ],
    },
  ]);
});

it.prop([anyStringArb])('parseTokens never throws', (src) => {
  expect(() => parseTokens(src)).not.toThrow();
});

// it.todo.prop([anyStringArb, commentArb])(
//   'adding line comments instead of newlines never changes the result',
//   (src, comment) => {
//     const tokens = parseTokens(src);
//     const withComments = parseTokens(withLineComments());
//     expect(tokens).toStrictEqual(withComments);

//     function withLineComments(): string {
//       let result = src;
//       for (const token of [...tokens].reverse()) {
//         if (token.type === 'newline') {
//           const startString = result.slice(0, token.start);
//           const endString = result.slice(token.end);
//           result = `${startString}//${comment}\n${endString}`;
//         }
//       }
//       return result;
//     }
//   }
// );

// it.todo.prop([anyStringArb, blockCommentArb])(
//   'adding block comments between tokens never changes the result',
//   (src, comment) => {
//     const tokens = parseTokens(src);
//     const withComments = parseTokens(withBlockComments());
//     expect(tokens).toStrictEqual(withComments);

//     function withBlockComments(): string {
//       let result = src;
//       for (const [i, token] of [...tokens].reverse().entries()) {
//         if (i === tokens.length - 1) {
//           result = `${result}/*${comment}*/`;
//           continue;
//         }

//         // insert block comment between tokens
//         const prevToken = tokens[i + 1];
//         const startString = result.slice(0, token.end);
//         const endString = result.slice(prevToken.start);
//         result = `${startString}/*${comment}*/${endString}`;
//       }
//       return result;
//     }
//   }
// );

describe('ts parity TODOs', () => {
  describe('string token', () => {
    test.todo('string token escapes');
    test.todo('unclosed string token');
    test.todo('unclosed string token escape');
    test.todo('string token with newline escape');
    test.todo('unclosed string token before newline');
    test('multiline strings', () => {
      const src = `"""
          hello
          world"""`;
      const [index, token] = parseToken(src, 0);

      expect(index).toBe(src.length);
      expect(stripPositionsDeep(token)).toEqual({
        type: 'string',
        src,
        value: 'hello\nworld',
      });
    });
  });

  describe('template token', () => {
    test('string template', () => {
      const src = `"hello \\(1 + 2) world"`;
      const [index, token] = parseToken(src, 0);

      expect(index).toBe(src.length);
      expect(stripPositionsDeep(token)).toEqual({
        type: 'template',
        src,
        parts: [
          { type: 'string', value: 'hello ' },
          {
            type: 'expr',
            tokens: [
              { type: 'number', src: '1', value: 1 },
              { type: 'identifier', src: '+' },
              { type: 'number', src: '2', value: 2 },
            ],
          },
          { type: 'string', value: ' world' },
        ],
      });
    });

    test('multiline string template', () => {
      const src = `"""
          hello \\(1 + 2)
          world"""`;
      const [index, token] = parseToken(src, 0);

      expect(index).toBe(src.length);
      expect(stripPositionsDeep(token)).toEqual({
        type: 'template',
        src,
        parts: [
          { type: 'string', value: 'hello ' },
          {
            type: 'expr',
            tokens: [
              { type: 'number', src: '1', value: 1 },
              { type: 'identifier', src: '+' },
              { type: 'number', src: '2', value: 2 },
            ],
          },
          { type: 'string', value: '\nworld' },
        ],
      });
    });
  });

  describe('number token', () => {
    test('hex literals with error', () => {
      const [, token] = parseToken('0x_', 0);

      expect(token.type).toBe('error');
      expect(token.src).toBe('0x_');
      expect(token.cause.message).toBe('Invalid hex literal');
    });

    test('octal literals with error', () => {
      const [, token] = parseToken('0o_', 0);

      expect(token.type).toBe('error');
      expect(token.src).toBe('0o_');
      expect(token.cause.message).toBe('Invalid octal literal');
    });

    test('binary literals with error', () => {
      const [, token] = parseToken('0b_', 0);

      expect(token.type).toBe('error');
      expect(token.src).toBe('0b_');
      expect(token.cause.message).toBe('Invalid binary literal');
    });
  });

  describe('comments', () => {
    test.todo(
      'adding line comments instead of newlines never changes the resulting token'
    );
    test.todo('adding block comments never changes the result');
  });

  describe('parser invariants', () => {
    test.todo('parseToken never throws');
    test.todo('parseStringToken never throws');
    test.todo('parseMultilineStringToken never throws');
  });
});
