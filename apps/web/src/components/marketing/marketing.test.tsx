import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { NoticeBanner } from '@/components/auth/notice-banner';
import { MarketingFooter } from '@/components/layout/marketing-footer';
import { MarketingHeader } from '@/components/layout/marketing-header';
import { SetupRedirect } from '@/components/layout/setup-redirect';
import { resolveBrandName } from '@/lib/brand';
import { emptyLegal, systemInfo } from '../../../test/access-fixtures';
import { FakeApi } from '../../../test/fake-api';
import { makeMe } from '../../../test/fixtures';
import { navigation } from '../../../test/navigation';
import { renderApp } from '../../../test/render';
import { AboutView } from './about-view';
import { MetadataAttribution, resetTmdbLogoProbe, TMDB_NOTICE } from './attribution';
import { EmailCapture, signupWithEmailHref } from './email-capture';
import { HelpView } from './help-view';
import { LandingFaq } from './landing-faq';
import { WatchEverywhere } from './landing-sections';
import { externalLegalUrl, LegalDocument, legalNavigation } from './legal-document';

const api = (legal = emptyLegal(), info = systemInfo()) =>
  new FakeApi().on('GET', '/system/info', () => info).on('GET', '/system/legal', () => legal);

describe('<LegalDocument>', () => {
  it('renders the operator’s Markdown safely', async () => {
    const legal = {
      ...emptyLegal(),
      operatorName: 'Cloud Nine Media',
      terms: {
        markdown: '# Terms of service\n\n**Be kind.** <script>window.hacked = true</script> [x](javascript:alert(1))',
        url: 'https://ignored.example/terms',
      },
    };
    const go = vi.spyOn(legalNavigation, 'go').mockImplementation(() => undefined);
    const { container } = renderApp(<LegalDocument kind="terms" />, { api: api(legal) });
    expect(await screen.findByRole('heading', { level: 2, name: 'Terms of service' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeInTheDocument();
    expect(screen.getByText('Provided by Cloud Nine Media.')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(container).toHaveTextContent('<script>window.hacked = true</script>');
    expect((window as { hacked?: boolean }).hacked).toBeUndefined();
    // Markdown wins over the link: no redirect.
    expect(go).not.toHaveBeenCalled();
  });

  it('sends visitors to the operator’s published page when there is only a link', async () => {
    const go = vi.spyOn(legalNavigation, 'go').mockImplementation(() => undefined);
    const legal = { ...emptyLegal(), privacy: { markdown: null, url: 'https://cloudnine.example/privacy' } };
    renderApp(<LegalDocument kind="privacy" />, { api: api(legal) });
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://cloudnine.example/privacy'));
    expect(screen.getByRole('link', { name: /Open the privacy policy/ })).toHaveAttribute(
      'href',
      'https://cloudnine.example/privacy',
    );
  });

  it('never follows a non-web link', () => {
    expect(externalLegalUrl('javascript:alert(1)')).toBeNull();
    expect(externalLegalUrl('//evil.example')).toBeNull();
    expect(externalLegalUrl(' https://ok.example/terms ')).toBe('https://ok.example/terms');
  });

  it('explains when the operator has not published the document', async () => {
    const legal = { ...emptyLegal(), contactEmail: 'legal@cloudnine.example' };
    renderApp(<LegalDocument kind="terms" />, { api: api(legal) });
    expect(await screen.findByText('The terms of use aren’t published yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'legal@cloudnine.example' })).toHaveAttribute(
      'href',
      'mailto:legal@cloudnine.example?subject=Terms%20of%20use',
    );
  });

  it('points owners to the legal settings', async () => {
    renderApp(<LegalDocument kind="privacy" />, { api: api(), me: makeMe({ role: 'owner' }) });
    expect(await screen.findByRole('link', { name: /Admin › Settings › Legal/ })).toHaveAttribute(
      'href',
      '/admin/settings#legal',
    );
  });
});

describe('<EmailCapture>', () => {
  it('validates and hands the email to sign-up', async () => {
    renderApp(<EmailCapture lead="Enter your email" />, { api: api() });
    const input = await screen.findByLabelText('Enter your email');
    await userEvent.click(screen.getByRole('button', { name: 'Get started' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your email address.');
    expect(navigation.router.push).not.toHaveBeenCalled();
    await userEvent.type(input, ' robin@example.test ');
    await userEvent.click(screen.getByRole('button', { name: 'Get started' }));
    expect(navigation.router.push).toHaveBeenCalledWith('/signup?email=robin%40example.test');
    expect(signupWithEmailHref('a+b@example.test')).toBe('/signup?email=a%2Bb%40example.test');
  });

  it('offers to sign in and explains invite links while sign-ups are closed', async () => {
    renderApp(<EmailCapture lead="Enter your email" />, { api: api(emptyLegal(), systemInfo({ registrationOpen: false })) });
    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.getByText(/Open the invite link the server owner sent you/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('offers signed-in visitors a way into the app instead', async () => {
    renderApp(<EmailCapture />, { api: api(), me: makeMe() });
    expect(await screen.findByRole('link', { name: 'Open Cloud Nine' })).toHaveAttribute('href', '/browse');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('<LandingFaq>', () => {
  it('explains how to join (invite links while sign-ups are closed) and opens one answer at a time', async () => {
    renderApp(<LandingFaq brandName="Cloud Nine" />, { api: api(emptyLegal(), systemInfo({ registrationOpen: false })) });
    const join = await screen.findByRole('button', { name: 'How do I join Cloud Nine?' });
    expect(join).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(join);
    expect(join).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText(/Ask the server owner for an invite link/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Where can I watch?' }));
    expect(join).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByText('localhost:3000/activate')).toBeInTheDocument();
  });

  it('links to sign-up while anyone may sign up', async () => {
    renderApp(<LandingFaq brandName="Cloud Nine" />, { api: api() });
    await userEvent.click(await screen.findByRole('button', { name: 'How do I join Cloud Nine?' }));
    expect(await screen.findByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/signup');
  });
});

describe('runtime brand name', () => {
  it('prefers the server’s name, falling back to the build-time brand', () => {
    expect(resolveBrandName('  Cloud Nine  ', 'Fallback')).toBe('Cloud Nine');
    expect(resolveBrandName('', 'Fallback')).toBe('Fallback');
    expect(resolveBrandName(null, 'Fallback')).toBe('Fallback');
  });

  it('brands the header and footer with the server’s name', async () => {
    const legal = { ...emptyLegal(), operatorName: 'Cloud Nine Media' };
    renderApp(
      <>
        <MarketingHeader />
        <MarketingFooter />
      </>,
      { api: api(legal), me: makeMe() },
    );
    expect(await screen.findByRole('link', { name: 'Open Cloud Nine' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Cloud Nine home' }).length).toBeGreaterThan(0);
    const footer = screen.getByRole('contentinfo');
    expect(await within(footer).findByText(/© \d{4} Cloud Nine Media\. All rights reserved\. Powered by Vyntrix\./)).toBeInTheDocument();
    expect(footer).toHaveTextContent(TMDB_NOTICE);
    expect(within(footer).getByRole('img', { name: 'TMDB logo' })).toBeInTheDocument();
  });
});

describe('TMDB logo', () => {
  /**
   * The browser's answers: the logo endpoint (`fetch` with `redirect: 'manual'`: 204 without a logo, an opaque
   * redirect with one) and the image itself (jsdom never loads images).
   */
  const fakeBrowser = (endpoint: { status: number; type: string }, image: 'load' | 'error' = 'load') => {
    const fetched: Array<{ url: string; redirect?: string }> = [];
    const images: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      fetched.push({ url, redirect: init?.redirect });
      return { status: endpoint.status, type: endpoint.type, ok: endpoint.status >= 200 && endpoint.status < 300 };
    });
    class FakeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        images.push(value);
        setTimeout(() => (image === 'load' ? this.onload?.() : this.onerror?.()), 0);
      }
    }
    vi.stubGlobal('Image', FakeImage);
    resetTmdbLogoProbe();
    return { fetched, images };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

  it('shows the operator’s logo (TMDB_LOGO_URL, read by the web app at runtime) once the endpoint has one', async () => {
    const { fetched, images } = fakeBrowser({ status: 0, type: 'opaqueredirect' });
    try {
      renderApp(<MetadataAttribution />, { api: api() });
      // First paint (and the server render) is the placeholder, then the logo from the endpoint.
      expect(screen.getByRole('img', { name: 'TMDB logo' })).toBeInTheDocument();
      const logo = await screen.findByRole('img', { name: 'TMDB' });
      expect(logo).toHaveAttribute('src', '/attribution/tmdb-logo');
      expect(screen.queryByRole('img', { name: 'TMDB logo' })).not.toBeInTheDocument();
      expect(fetched).toEqual([{ url: '/attribution/tmdb-logo', redirect: 'manual' }]);
      expect(images).toEqual(['/attribution/tmdb-logo']);
    } finally {
      vi.unstubAllGlobals();
      resetTmdbLogoProbe();
    }
  });

  it('keeps the labelled placeholder while no logo is configured (204 No Content), without loading an image', async () => {
    const { fetched, images } = fakeBrowser({ status: 204, type: 'basic' });
    try {
      renderApp(<MetadataAttribution />, { api: api() });
      await waitFor(() => expect(fetched).toHaveLength(1));
      await settle();
      expect(screen.getByRole('img', { name: 'TMDB logo' })).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'TMDB' })).not.toBeInTheDocument();
      expect(images).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      resetTmdbLogoProbe();
    }
  });

  it('keeps the placeholder when the configured logo does not load', async () => {
    const { images } = fakeBrowser({ status: 0, type: 'opaqueredirect' }, 'error');
    try {
      renderApp(<MetadataAttribution />, { api: api() });
      await waitFor(() => expect(images).toHaveLength(1));
      await settle();
      expect(screen.getByRole('img', { name: 'TMDB logo' })).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'TMDB' })).not.toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
      resetTmdbLogoProbe();
    }
  });

  it('asks once per page, however many attributions it shows', async () => {
    const { fetched } = fakeBrowser({ status: 204, type: 'basic' });
    try {
      renderApp(
        <>
          <MetadataAttribution />
          <MetadataAttribution size="md" />
        </>,
        { api: api() },
      );
      await waitFor(() => expect(fetched).toHaveLength(1));
      await settle();
      expect(fetched).toHaveLength(1);
      expect(screen.getAllByRole('img', { name: 'TMDB logo' })).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
      resetTmdbLogoProbe();
    }
  });
});

describe('<AboutView>', () => {
  it('shows the server name, version and the providers’ attribution', async () => {
    renderApp(<AboutView />, { api: api() });
    expect(await screen.findByRole('heading', { level: 1, name: 'About Cloud Nine' })).toBeInTheDocument();
    expect(await screen.findByText('Vyntrix 1.2.3')).toBeInTheDocument();
    // The web app's own version is labelled as such (it used to read "Website: 0.1.0").
    expect(screen.queryByText('Website')).not.toBeInTheDocument();
    expect(screen.getByText('Server version')).toBeInTheDocument();
    expect(screen.getByText(TMDB_NOTICE, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'TMDB logo' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'TheTVDB' })).toHaveAttribute('href', 'https://thetvdb.com/');
  });
});

describe('<HelpView>', () => {
  it('groups answers by topic and explains how to get access', async () => {
    renderApp(<HelpView />, { api: api({ ...emptyLegal(), contactEmail: 'help@cloudnine.example' }) });
    for (const topic of ['Devices', 'Signing in on a TV', 'Profiles', 'Kids', 'Video quality & playback', 'Access & invites']) {
      expect(screen.getByRole('heading', { level: 2, name: topic })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole('button', { name: 'Do I have to pay?' }));
    expect(await screen.findByText(/There is nothing to buy here/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'How do I get access?' }));
    const answer = await screen.findByRole('region', { name: 'How do I get access?' });
    expect(within(answer).getByRole('link', { name: 'help@cloudnine.example' })).toHaveAttribute(
      'href',
      'mailto:help@cloudnine.example?subject=Access%20to%20Cloud%20Nine',
    );
  });

  it('answers with the signed-in account’s own limits', async () => {
    renderApp(<HelpView />, { api: api(), me: makeMe({ entitlements: { maxQuality: '2160p', maxStreams: 3 } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'What picture quality do I get?' }));
    expect(await screen.findByText(/yours goes up to 4K Ultra HD \(2160p\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'How many screens can watch at the same time?' }));
    expect(await screen.findByText(/yours allows 3 at a time/)).toBeInTheDocument();
  });
});

describe('<NoticeBanner>', () => {
  it('welcomes new accounts with the server’s name', async () => {
    renderApp(<NoticeBanner notice="welcome" />, { api: api() });
    expect(await screen.findByText('Welcome to Cloud Nine')).toBeInTheDocument();
  });
});

describe('<WatchEverywhere>', () => {
  it('draws four device illustrations without duplicate element ids', () => {
    const { container } = renderApp(<WatchEverywhere brandName="Cloud Nine" />, { api: api() });
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id);
    expect(ids.length).toBeGreaterThan(4);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });
});

describe('<SetupRedirect> (landing page)', () => {
  it('sends the first visitor of a brand-new server to the setup wizard', async () => {
    renderApp(<SetupRedirect />, { api: api(emptyLegal(), systemInfo({ setupRequired: true })) });
    await waitFor(() => expect(navigation.router.replace).toHaveBeenCalledWith('/setup'));
  });

  it('stays on the landing page once the server is set up', async () => {
    const fake = api();
    renderApp(<SetupRedirect />, { api: fake });
    await waitFor(() => expect(fake.calls.some((c) => c.path === '/system/info')).toBe(true));
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });
});

