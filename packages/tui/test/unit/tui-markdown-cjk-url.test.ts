import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Markdown,
  type MarkdownTheme,
  resetCapabilitiesCache,
  setCapabilities,
} from '../../src/tui/engine/public.js';

const passthrough = (value: string): string => value;

const theme: MarkdownTheme = {
  heading: passthrough,
  link: passthrough,
  linkUrl: passthrough,
  code: passthrough,
  codeBlock: passthrough,
  codeBlockBorder: passthrough,
  quote: passthrough,
  quoteBorder: passthrough,
  hr: passthrough,
  listBullet: passthrough,
  bold: passthrough,
  italic: passthrough,
  strikethrough: passthrough,
  underline: passthrough,
};

const OSC8_SEQUENCE = /\u001b\]8;;([^\u001b]*)\u001b\\/gu;

function renderLinks(source: string): { hrefs: string[]; visibleText: string } {
  const rendered = new Markdown(source, 0, 0, theme).render(200).join('\n');
  const hrefs = [...rendered.matchAll(OSC8_SEQUENCE)].map((match) => match[1] ?? '').filter(Boolean);
  return { hrefs, visibleText: rendered.replace(OSC8_SEQUENCE, '').trimEnd() };
}

describe('Markdown bare URL boundaries', () => {
  beforeEach(() => {
    setCapabilities({ images: null, trueColor: true, hyperlinks: true });
  });

  afterEach(() => {
    resetCapabilitiesCache();
  });

  it('splits bare URLs separated by an ideographic comma', () => {
    const source =
      '來源：https://scriptc.dev、https://www.npmjs.com/package/scriptc、https://github.com/vercel-labs/scriptc';
    const { hrefs, visibleText } = renderLinks(source);

    expect(hrefs).toEqual([
      'https://scriptc.dev',
      'https://www.npmjs.com/package/scriptc',
      'https://github.com/vercel-labs/scriptc',
    ]);
    expect(visibleText).toBe(source);
  });

  it.each(['、', '，', '。', '；', '：', '！', '？', '）', '】', '」', '》'] as const)(
    'ends a bare URL at %s',
    (delimiter) => {
      expect(renderLinks(`https://first.dev/a${delimiter}https://second.dev/b`).hrefs).toEqual([
        'https://first.dev/a',
        'https://second.dev/b',
      ]);
    },
  );

  it('keeps a bare URL inside fullwidth parentheses intact', () => {
    const { hrefs, visibleText } = renderLinks('（https://first.dev/a）');

    expect(hrefs).toEqual(['https://first.dev/a']);
    expect(visibleText).toBe('（https://first.dev/a）');
  });

  it.each([
    ['query strings and fragments', 'https://example.com/a/b?x=1&y=2#frag'],
    ['percent-encoding', 'https://example.com/%E4%B8%AD%E6%96%87?q=%20a'],
    ['balanced parentheses', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
    ['unencoded non-ASCII letters', 'https://zh.wikipedia.org/wiki/中文'],
  ] as const)('keeps %s inside a single link', (_label, url) => {
    expect(renderLinks(url).hrefs).toEqual([url]);
  });

  it('still trims trailing ASCII punctuation', () => {
    expect(renderLinks('See https://example.com/page.').hrefs).toEqual(['https://example.com/page']);
  });

  it('leaves explicit markdown links untouched', () => {
    const { hrefs, visibleText } = renderLinks('[docs](https://example.com/docs)');

    expect(hrefs).toEqual(['https://example.com/docs']);
    expect(visibleText).toBe('docs');
  });
});
