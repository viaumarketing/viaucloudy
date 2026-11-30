import { describe, expect, it } from 'vitest';
import { inlineText, parseMarkdownBlocks } from '../src/lib/markdown';

describe('parseMarkdownBlocks (operator legal documents)', () => {
  it('splits headings, paragraphs and lists', () => {
    const md = [
      '# Terms of Use',
      '',
      'These terms apply to',
      'every member.',
      '',
      '## Your account',
      '- Keep your password **secret**.',
      '- One account per person,',
      '  shared within a household.',
      '',
      '1. First',
      '2) Second',
    ].join('\n');
    expect(parseMarkdownBlocks(md)).toEqual([
      { type: 'heading', level: 1, text: 'Terms of Use' },
      { type: 'paragraph', text: 'These terms apply to every member.' },
      { type: 'heading', level: 2, text: 'Your account' },
      {
        type: 'list',
        ordered: false,
        items: ['Keep your password secret.', 'One account per person, shared within a household.'],
      },
      { type: 'list', ordered: true, items: ['First', 'Second'] },
    ]);
  });

  it('starts a list right after a lead-in line and ends it at a plain line', () => {
    expect(parseMarkdownBlocks('We collect:\n- your email\n- what you watch\nNothing else.')).toEqual([
      { type: 'paragraph', text: 'We collect:' },
      { type: 'list', ordered: false, items: ['your email', 'what you watch'] },
      { type: 'paragraph', text: 'Nothing else.' },
    ]);
  });

  it('handles Windows line endings, closing hashes and rules', () => {
    expect(parseMarkdownBlocks('## Privacy ##\r\n\r\n---\r\nText')).toEqual([
      { type: 'heading', level: 2, text: 'Privacy' },
      { type: 'paragraph', text: 'Text' },
    ]);
  });
});

describe('inlineText', () => {
  it('drops emphasis on both sides (not only the opening mark)', () => {
    expect(inlineText('Read *carefully* and _slowly_, **really**.')).toBe(
      'Read carefully and slowly, really.',
    );
    expect(inlineText('Use `code` and ~~old~~ text')).toBe('Use code and old text');
  });

  it('keeps underscores and asterisks inside words', () => {
    expect(inlineText('snake_case_name and 2*3*4')).toBe('snake_case_name and 2*3*4');
  });

  it('shows links as label and address, images as alt text', () => {
    expect(inlineText('See [our policy](https://example.com/privacy "Privacy").')).toBe(
      'See our policy (https://example.com/privacy).',
    );
    expect(inlineText('[https://example.com](https://example.com)')).toBe('https://example.com');
    expect(inlineText('![Logo](logo.png) Acme')).toBe('Logo Acme');
    expect(inlineText('Mail <https://example.com/contact>')).toBe('Mail https://example.com/contact');
  });

  it('strips HTML tags and resolves escapes', () => {
    expect(inlineText('<b>Bold</b> <script>x</script>text')).toBe('Bold xtext');
    expect(inlineText('1\\. Not a list \\*star\\*')).toBe('1. Not a list *star*');
  });
});
