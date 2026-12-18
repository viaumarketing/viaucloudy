import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Logo } from './logo';

const gradientIds = (container: HTMLElement) =>
  [...container.querySelectorAll('linearGradient')].map((gradient) => gradient.id);

describe('<Logo>', () => {
  it('is an image named after the brand, or hidden when decorative', () => {
    const { container } = render(
      <>
        <Logo />
        <Logo variant="mark" decorative />
      </>,
    );
    expect(screen.getByRole('img', { name: 'Vyntrix' })).toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(1);
    const svgs = container.querySelectorAll('svg');
    expect(svgs[1]).toHaveAttribute('aria-hidden', 'true');
    expect(svgs[1]?.querySelector('title')).toBeNull();
  });

  it('gives every instance its own gradient ids (two logos on a page must not share fills)', () => {
    const { container } = render(
      <>
        <Logo />
        <Logo />
        <Logo variant="mark" tone="light" />
      </>,
    );
    const ids = gradientIds(container);
    expect(ids).toHaveLength(3); // one per mark: the wordmark is solid
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/); // usable in url(#…)
    for (const path of container.querySelectorAll('path[fill^="url("]')) {
      const ref = path.getAttribute('fill')!.slice(5, -1);
      expect(ids).toContain(ref);
    }
  });

  it('draws the wordmark in one solid colour per tone', () => {
    for (const [tone, colour] of [['dark', '#F4F6FB'], ['light', '#07090F']] as const) {
      const { container, unmount } = render(<Logo variant="wordmark" tone={tone} />);
      expect(gradientIds(container)).toEqual([]);
      const fills = [...container.querySelectorAll('path')].map((path) => path.getAttribute('fill'));
      expect(new Set(fills)).toEqual(new Set([colour]));
      unmount();
    }
  });

  it('renders a single colour without gradients when mono', () => {
    const { container } = render(<Logo mono="currentColor" />);
    expect(gradientIds(container)).toEqual([]);
    const fills = [...container.querySelectorAll('path')].map((path) => path.getAttribute('fill'));
    expect(new Set(fills)).toEqual(new Set(['currentColor']));
  });
});
