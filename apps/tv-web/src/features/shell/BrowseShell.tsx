import { getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { useApi, useSession } from '@viaucloudy/app-core';
import { Film, Home, ListVideo, Search, Settings, Tv, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useBackHandler, useRouter } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { initialOf } from '../../lib/format';
import type { RouteName } from '../../lib/router';
import { Mark } from '../../ui/Logo';
import './shell.css';

export type Section = Extract<RouteName, 'home' | 'shows' | 'movies' | 'search' | 'myList' | 'settings'>;

interface NavItem {
  section: Section;
  label: string;
  icon: LucideIcon;
  path: string;
}

const ITEMS: NavItem[] = [
  { section: 'search', label: 'Search', icon: Search, path: '/search' },
  { section: 'home', label: 'Home', icon: Home, path: '/home' },
  { section: 'shows', label: 'Shows', icon: Tv, path: '/shows' },
  { section: 'movies', label: 'Movies', icon: Film, path: '/movies' },
  { section: 'myList', label: 'My List', icon: ListVideo, path: '/my-list' },
  { section: 'settings', label: 'Settings', icon: Settings, path: '/settings' },
];

/** Kids profiles get a smaller rail: no Shows / Movies split. */
const KIDS_SECTIONS: ReadonlySet<Section> = new Set(['search', 'home', 'myList', 'settings']);

export const navItemsFor = (kids: boolean): NavItem[] => (kids ? ITEMS.filter((i) => KIDS_SECTIONS.has(i.section)) : ITEMS);

export const NAV_KEY = (section: Section) => `nav:${section}`;
const RAIL_KEY = 'nav-rail';
const CONTENT_KEY = 'browse-content';

/**
 * The browse sections (Home, Shows, Movies, Search, My List, Settings) with the navigation rail on the left: icons
 * only, expanding with labels while it has focus. Entering it always lands on the current section; Right goes back
 * to the content where focus was. Back from the content goes to the rail, from the rail to Home, and on Home's
 * rail the app's exit prompt opens.
 */
export function BrowseShell({ section, children }: { section: Section; children: ReactNode }) {
  const router = useRouter();
  const session = useSession();
  const kids = session.isKidsProfile;
  const items = navItemsFor(kids);

  useBackHandler(() => {
    const focused = getCurrentFocusKey() ?? '';
    if (!focused.startsWith('nav')) {
      void setFocus(NAV_KEY(section));
      return true;
    }
    if (section !== 'home') {
      router.reset('/home');
      return true;
    }
    return false; // Home's rail: the exit prompt.
  });

  return (
    <div className={`screen browse ${kids ? 'is-kids' : ''}`} data-testid={`browse-${section}`}>
      {/*
        The content's focus group starts right of the rail (so the spatial navigation sees the rail on its left and
        the content on the rail's right); its inner box moves back to x = 0 so artwork stays full-bleed.
      */}
      <FocusGroup focusKey={CONTENT_KEY} className="browse-content">
        <div className="browse-content-inner">{children}</div>
      </FocusGroup>
      <FocusGroup
        focusKey={RAIL_KEY}
        className="rail"
        preferredChildFocusKey={NAV_KEY(section)}
        saveLastFocusedChild={false}
        boundary={['up', 'down', 'left']}
        forceFocus
        role="navigation"
        label="Main menu"
        testId="nav-rail"
      >
        {(open) => (
          <>
            <div className={`rail-backdrop ${open ? 'is-open' : ''}`} aria-hidden="true" />
            <div className="rail-brand" aria-hidden="true">
              <Mark size={56} />
            </div>
            <ProfileButton open={open} />
            <div className="rail-items">
              {items.map((item) => (
                <RailItem
                  key={item.section}
                  item={item}
                  open={open}
                  current={item.section === section}
                  onSelect={() => {
                    if (item.section === section) {
                      void setFocus(CONTENT_KEY);
                      return;
                    }
                    router.reset(item.path);
                  }}
                />
              ))}
            </div>
            {kids ? (
              <div className={`rail-kids ${open ? 'is-open' : ''}`}>
                <span className="badge badge-kids">Kids</span>
              </div>
            ) : null}
          </>
        )}
      </FocusGroup>
    </div>
  );
}

function RailItem({ item, open, current, onSelect }: { item: NavItem; open: boolean; current: boolean; onSelect: () => void }) {
  const Icon = item.icon;
  return (
    <Focusable
      focusKey={NAV_KEY(item.section)}
      className={`rail-item ${current ? 'is-current' : ''}`}
      onEnter={onSelect}
      label={item.label}
      testId={`nav-${item.section}`}
    >
      <span className="rail-icon">
        <Icon aria-hidden="true" strokeWidth={2.25} />
      </span>
      <span className={`rail-label ${open ? 'is-open' : ''}`}>{item.label}</span>
      {current ? <span className="rail-current" aria-hidden="true" /> : null}
    </Focusable>
  );
}

function ProfileButton({ open }: { open: boolean }) {
  const { profile } = useSession();
  const api = useApi();
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  if (!profile) return null;
  return (
    <Focusable
      focusKey="nav-profile"
      className="rail-item rail-profile"
      onEnter={() => router.reset('/profiles')}
      label={`Switch profile (now ${profile.name})`}
      testId="nav-profile"
    >
      <span className="rail-avatar">
        {failed ? (
          <span>{initialOf(profile.name)}</span>
        ) : (
          <img src={api.absolute(profile.avatarUrl)} alt="" onError={() => setFailed(true)} draggable={false} />
        )}
      </span>
      <span className={`rail-label ${open ? 'is-open' : ''}`}>
        <span className="rail-profile-name">{profile.name}</span>
        <span className="rail-profile-hint">Switch profile</span>
      </span>
    </Focusable>
  );
}
