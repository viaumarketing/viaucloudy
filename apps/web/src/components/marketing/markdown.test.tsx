import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from './markdown';
import { parseMarkdown, safeHref } from './markdown-parse';

const renderMd = (source: string) => render(<Markdown source={source} />).container;

describe('safeHref', () => {
  it('allows web, mail, same-site and anchor links', () => {
    expect(safeHref('https://example.test/terms')).toBe('https://example.test/terms');
    expect(safeHref('http://example.test')).toBe('http://example.test');
    expect(safeHref('mailto:legal@example.test')).toBe('mailto:legal@example.test');
    expect(safeHref('/legal/privacy')).toBe('/legal/privacy');
    expect(safeHref('#cookies')).toBe('#cookies');
  });

  it('refuses script, data and protocol-relative targets, however they are disguised', () => {
    for (const href of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'java\nscript:alert(1)',
      ' javascript:alert(1)',
      'jav\tascript:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html;base64,PHNjcmlwdD4=',
      '//evil.example',
      '/\\evil.example',
      'https:/\\evil.example',
      'file:///etc/passwd',
    ]) {
      expect(safeHref(href), href).toBeNull();
    }
  });
});

describe('<Markdown>', () => {
  it('renders headings (shifted under the page title), paragraphs and emphasis', () => {
    const el = renderMd('# Terms\n\nWelcome to **Cloud Nine**, the _best_ place.\n\n## 1. Your account\n\nKeep it ~~secret~~ safe.');
    expect(screen.getByRole('heading', { level: 2, name: 'Terms' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: '1. Your account' })).toHaveAttribute('id', '1-your-account');
    expect(el.querySelector('strong')).toHaveTextContent('Cloud Nine');
    expect(el.querySelector('em')).toHaveTextContent('best');
    expect(el.querySelector('del')).toHaveTextContent('secret');
  });

  it('renders lists, quotes, code and rules', () => {
    const el = renderMd('- one\n- two\n  - nested\n\n3. third\n4. fourth\n\n> quoted\n\n```\nconst x = 1;\n```\n\n---\n\nUse `code`.');
    const lists = el.querySelectorAll('ul');
    expect(lists).toHaveLength(2);
    expect(within(lists[0] as HTMLElement).getAllByRole('listitem')).toHaveLength(3);
    expect(el.querySelector('ol')).toHaveAttribute('start', '3');
    expect(el.querySelector('blockquote')).toHaveTextContent('quoted');
    expect(el.querySelector('pre code')).toHaveTextContent('const x = 1;');
    expect(el.querySelector('hr')).not.toBeNull();
    expect(el.querySelector('p code')).toHaveTextContent('code');
  });

  it('shows raw HTML as text instead of rendering it', () => {
    const el = renderMd(
      'Hello <script>alert("x")</script> and <img src=x onerror="alert(1)"> <iframe src="https://evil.example"></iframe>\n\n<div onclick="steal()">click</div>',
    );
    expect(el.querySelector('script, img, iframe, [onclick], [onerror]')).toBeNull();
    expect(el).toHaveTextContent('<script>alert("x")</script>');
    expect(el).toHaveTextContent('<div onclick="steal()">click</div>');
  });

  it('only links to safe targets and opens external ones in a new tab', () => {
    const el = renderMd(
      '[site](https://example.test) [bad](javascript:alert(1)) [data](data:text/html,hi) [page](/help) <https://auto.example> <legal@example.test> visit https://bare.example/path.',
    );
    const links = Array.from(el.querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://example.test',
      '/help',
      'https://auto.example',
      'mailto:legal@example.test',
      'https://bare.example/path',
    ]);
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    expect(links[1]).not.toHaveAttribute('target');
    // Unsafe links keep their text, without a link.
    expect(el).toHaveTextContent('bad');
    expect(el).toHaveTextContent('data');
    expect(el.innerHTML).not.toMatch(/javascript:|data:text/);
  });

  it('reads balanced parentheses in link targets', () => {
    const el = renderMd('[wiki](https://en.example/A_(b)) and [click](javascript:alert(1)) done');
    expect(el.querySelector('a')).toHaveAttribute('href', 'https://en.example/A_(b)');
    expect(el.querySelectorAll('a')).toHaveLength(1);
    expect(el).toHaveTextContent('wiki (opens in a new tab) and click done');
  });

  it('renders images as their alt text (no third-party requests)', () => {
    const el = renderMd('![Company logo](https://tracker.example/pixel.png)');
    expect(el.querySelector('img')).toBeNull();
    expect(el).toHaveTextContent('Company logo');
  });

  it('keeps escaped characters and snake_case literal', () => {
    const el = renderMd('Call \\*not emphasis\\* and keep some_variable_name intact.');
    expect(el.querySelector('em')).toBeNull();
    expect(el).toHaveTextContent('Call *not emphasis* and keep some_variable_name intact.');
  });

  it('stays fast on pathological input', () => {
    const start = performance.now();
    parseMarkdown(`${'*a '.repeat(5000)}\n\n${'['.repeat(5000)}\n\n${'> '.repeat(200)}deep\n\n${'_'.repeat(10000)}`);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});

describe('<Markdown> ids and titles', () => {
  it('never reuses an id of the app shell (a "Main" heading must not take the skip link target)', () => {
    const el = renderMd('## Main\n\nText\n\n## Main\n\nMore');
    const ids = [...el.querySelectorAll('[id]')].map((node) => node.id);
    expect(ids).not.toContain('main');
    expect(ids).toEqual(['main-1', 'main-2']);
  });

  it('leaves out a first heading that only repeats the page title', () => {
    render(<Markdown source={'# Terms of Use\n\nHello.\n\n# Terms of use, part two'} pageTitle="Terms of use" />);
    expect(screen.queryByRole('heading', { name: 'Terms of Use' })).not.toBeInTheDocument();
    expect(screen.getByText('Hello.')).toBeInTheDocument();
    // Only the first one, and only a top-level heading.
    expect(screen.getByRole('heading', { name: 'Terms of use, part two' })).toBeInTheDocument();
  });

  it('keeps a first heading that says something else', () => {
    render(<Markdown source={'# Welcome\n\nHello.'} pageTitle="Terms of use" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Welcome' })).toBeInTheDocument();
  });
});

