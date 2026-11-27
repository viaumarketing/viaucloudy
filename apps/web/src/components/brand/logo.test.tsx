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
    expect(screen.getByRole('img', { name: 'ViauCloudy' })).toBeInTheDocument();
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
        <Logo variant="wordmark" tone="light" />
      </>,
    );
    const ids = gradientIds(container);
    expect(ids.length).toBeGreaterThanOrEqual(5);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/); // usable in url(#…)
    for (const path of container.querySelectorAll('path[fill^="url("]')) {
      const ref = path.getAttribute('fill')!.slice(5, -1);
      expect(ids).toContain(ref);
    }
  });

  it('renders a single colour without gradients when mono', () => {
    const { container } = render(<Logo mono="currentColor" />);
    expect(gradientIds(container)).toEqual([]);
    const fills = [...container.querySelectorAll('path')].map((path) => path.getAttribute('fill'));
    expect(new Set(fills)).toEqual(new Set(['currentColor']));
  });
});
