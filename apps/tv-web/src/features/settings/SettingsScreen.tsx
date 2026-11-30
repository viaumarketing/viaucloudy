import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import {
  formatDate,
  formatQuality,
  formatSubscriptionStatus,
  useLegalInfo,
  useSession,
  useSignOut,
  useSystemInfo,
  useUpdateProfile,
} from '@viaucloudy/app-core';
import { Info, LogOut, MonitorPlay, Server, Tv, User, Users, type LucideIcon } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { useRouter, useScreenFocus, useScreenMemory } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { ScrollArea } from '../../focus/ScrollArea';
import { APP_VERSION } from '../../lib/client';
import { displayUrl, languageName } from '../../lib/format';
import { setPlayerEngine, usePlayerEngine } from '../../lib/preferences';
import { useServer } from '../../lib/server';
import { displayHost } from '../../lib/serverAddress';
import { deviceName, platformVersion, runtime } from '../../platform/runtime';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { NotSecureBadge } from '../../ui/NotSecureBadge';
import { useToast } from '../../ui/Toast';
import './settings.css';

export const TMDB_NOTICE = 'This product uses the TMDB API but is not endorsed or certified by TMDB.';
export const TVDB_NOTICE =
  'TV information and images are provided by TheTVDB.com, but we are not endorsed or certified by TheTVDB.com or its affiliates.';

type SectionId = 'profile' | 'account' | 'tv' | 'about';

const SECTIONS: Array<{ id: SectionId; label: string; icon: LucideIcon }> = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'account', label: 'Account', icon: Users },
  { id: 'tv', label: 'This TV', icon: Tv },
  { id: 'about', label: 'About', icon: Info },
];

/** Kids profiles see Profile and About only (no account, sign-out or server settings). */
export const settingsSectionsFor = (kids: boolean) => SECTIONS.filter((s) => !kids || s.id === 'profile' || s.id === 'about');

const RUNTIME_LABEL = { tizen: 'Samsung Smart TV (Tizen)', webos: 'LG Smart TV (webOS)', browser: 'Web browser (preview)' } as const;

/** Settings: the profile, the account (read-only), this TV and About. Sections are picked on the left. */
export function SettingsScreen() {
  const session = useSession();
  const memory = useScreenMemory();
  const sections = settingsSectionsFor(session.isKidsProfile);
  const [active, setActive] = useState<SectionId>(() => {
    const saved = memory.get('section') as SectionId | undefined;
    return saved && sections.some((s) => s.id === saved) ? saved : 'profile';
  });
  useScreenFocus(`settings-tab-${active}`);

  return (
    <div className="page settings-page" data-testid="settings-screen">
      <h1 className="t-h1">Settings</h1>
      <div className="settings-body">
        <FocusGroup className="settings-tabs" focusKey="settings-tabs" preferredChildFocusKey={`settings-tab-${active}`} role="tablist" label="Settings sections">
          {sections.map((s) => {
            const Icon = s.icon;
            return (
              <Focusable
                key={s.id}
                focusKey={`settings-tab-${s.id}`}
                className={`settings-tab ${active === s.id ? 'is-selected' : ''}`}
                role="tab"
                checked={active === s.id}
                onFocused={() => {
                  setActive(s.id);
                  memory.set('section', s.id);
                }}
                onEnter={() => void setFocus('settings-panel')}
                testId={`settings-tab-${s.id}`}
              >
                <Icon aria-hidden="true" size={32} strokeWidth={2.25} />
                <span>{s.label}</span>
              </Focusable>
            );
          })}
        </FocusGroup>
        <FocusGroup focusKey="settings-panel" className="settings-panel" role="tabpanel">
          <ScrollArea className="settings-scroll" marginTop={60} marginBottom={60}>
            {active === 'profile' ? <ProfileSection /> : null}
            {active === 'account' ? <AccountSection /> : null}
            {active === 'tv' ? <TvSection /> : null}
            {active === 'about' ? <AboutSection /> : null}
          </ScrollArea>
        </FocusGroup>
      </div>
    </div>
  );
}

function SettingRow({
  label,
  value,
  focusKey,
  onPress,
  action,
  toggle,
  testId,
}: {
  label: string;
  value?: ReactNode;
  focusKey?: string;
  onPress?: () => void;
  /** Text of the action ("Change"). */
  action?: string;
  toggle?: boolean;
  testId?: string;
}) {
  if (!onPress) {
    return (
      <div className="setting-row" data-testid={testId}>
        <div className="setting-label">{label}</div>
        <div className="setting-value">{value}</div>
      </div>
    );
  }
  return (
    <Focusable
      focusKey={focusKey}
      className="setting-row is-interactive ring"
      onEnter={onPress}
      role={toggle === undefined ? 'button' : 'switch'}
      checked={toggle}
      label={`${label}${typeof value === 'string' ? `, ${value}` : ''}`}
      testId={testId}
    >
      <div className="setting-label">{label}</div>
      <div className="setting-value">
        {value}
        {toggle !== undefined ? (
          <span className={`switch ${toggle ? 'is-on' : ''}`} aria-hidden="true">
            <span />
          </span>
        ) : action ? (
          <span className="setting-action">{action}</span>
        ) : null}
      </div>
    </Focusable>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="t-h3 settings-heading">{children}</h2>;
}

function ProfileSection() {
  const { profile } = useSession();
  const router = useRouter();
  const update = useUpdateProfile();
  const toast = useToast();
  if (!profile) return null;
  const autoplay = profile.autoplayNextEpisode;
  return (
    <section data-testid="settings-profile">
      <SectionTitle>{profile.name}</SectionTitle>
      <SettingRow label="Switch profile" value="Who’s watching?" action="Open" onPress={() => router.reset('/profiles')} testId="settings-switch-profile" />
      <SettingRow
        label="Autoplay next episode"
        value={autoplay ? 'On' : 'Off'}
        toggle={autoplay}
        onPress={() =>
          update.mutate(
            { id: profile.id, input: { autoplayNextEpisode: !autoplay } },
            {
              onSuccess: () => toast(!autoplay ? 'Next episodes will play automatically' : 'Autoplay is off'),
              onError: () => toast('The setting couldn’t be saved. Try again.'),
            },
          )
        }
        testId="settings-autoplay"
      />
      <SettingRow label="Subtitles" value={profile.subtitleLanguage ? languageName(profile.subtitleLanguage) : 'Off'} />
      <SettingRow label="Audio" value={profile.audioLanguage ? languageName(profile.audioLanguage) : 'Original language'} />
      <p className="t-small t-subtle settings-note">Name, picture, PIN and languages are changed on the website, under Account → Profiles.</p>
    </section>
  );
}

function AccountSection() {
  const { me } = useSession();
  const signOut = useSignOut();
  const [confirm, setConfirm] = useState(false);
  if (!me) return null;
  const sub = me.subscription;
  const ent = me.entitlements;
  return (
    <section data-testid="settings-account">
      <SectionTitle>Account</SectionTitle>
      <SettingRow label="Email" value={me.user.email} />
      <SettingRow label="Membership" value={ent.isStaff && !sub ? 'Server owner' : (ent.planName ?? 'None')} />
      {sub ? <SettingRow label="Status" value={formatSubscriptionStatus(sub.status)} /> : null}
      {sub?.currentPeriodEnd ? (
        <SettingRow label={sub.cancelAtPeriodEnd ? 'Ends on' : 'Renews on'} value={formatDate(sub.currentPeriodEnd)} />
      ) : null}
      <SettingRow label="Includes" value={`Up to ${formatQuality(ent.maxQuality)} · ${ent.maxStreams} ${ent.maxStreams === 1 ? 'screen' : 'screens'} at a time`} />
      <p className="t-small t-subtle settings-note">Your membership and devices are managed on the website.</p>
      <div className="settings-actions">
        <Button label="Sign out of this TV" icon={LogOut} onPress={() => setConfirm(true)} testId="settings-sign-out" focusKey="settings-sign-out" />
      </div>
      {confirm ? (
        <Dialog title="Sign out of this TV?" onClose={() => setConfirm(false)} initialFocusKey="sign-out-cancel" testId="sign-out-dialog">
          <p className="t-body-lg t-muted" style={{ margin: '20px 0 0' }}>
            You’ll need a new code (or your password) to sign in here again.
          </p>
          <FocusGroup className="row dialog-actions" focusKey="sign-out-actions">
            <Button focusKey="sign-out-cancel" label="Cancel" size="lg" onPress={() => setConfirm(false)} />
            <Button
              focusKey="sign-out-confirm"
              label={signOut.isPending ? 'Signing out…' : 'Sign out'}
              icon={LogOut}
              variant="danger"
              size="lg"
              disabled={signOut.isPending}
              onPress={() => signOut.mutate()}
              testId="sign-out-confirm"
            />
          </FocusGroup>
        </Dialog>
      ) : null}
    </section>
  );
}

function TvSection() {
  const server = useServer();
  const engine = usePlayerEngine();
  const [confirm, setConfirm] = useState(false);
  const version = platformVersion(runtime);
  return (
    <section data-testid="settings-tv">
      <SectionTitle>This TV</SectionTitle>
      <SettingRow label="Device name" value={deviceName(runtime)} />
      <SettingRow label="Platform" value={`${RUNTIME_LABEL[runtime]}${version ? ` · ${version}` : ''}`} />
      <SettingRow label="App version" value={APP_VERSION} />
      {server.fixed ? (
        <SettingRow label="Server" value={server.url ? displayHost(server.url) : ''} />
      ) : (
        <SettingRow
          label="Server"
          value={server.url ? displayHost(server.url) : ''}
          action="Change"
          onPress={() => setConfirm(true)}
          testId="settings-change-server"
        />
      )}
      <NotSecureBadge />
      <SettingRow
        label="Use the TV’s built-in video player"
        value={engine === 'native' ? 'On' : 'Off (recommended)'}
        toggle={engine === 'native'}
        onPress={() => setPlayerEngine(engine === 'native' ? 'auto' : 'native')}
        testId="settings-player-engine"
      />
      <p className="t-small t-subtle settings-note">
        <MonitorPlay aria-hidden="true" size={22} style={{ verticalAlign: -4, marginRight: 8 }} />
        Turn it on only if videos stutter or stop on this TV.
      </p>
      {confirm ? (
        <Dialog title="Change server?" onClose={() => setConfirm(false)} initialFocusKey="server-cancel">
          <p className="t-body-lg t-muted" style={{ margin: '20px 0 0' }}>
            You’ll enter another server’s address. This TV stays signed in to {server.url ? displayHost(server.url) : 'this server'} if you come back.
          </p>
          <FocusGroup className="row dialog-actions" focusKey="server-actions">
            <Button focusKey="server-cancel" label="Cancel" size="lg" onPress={() => setConfirm(false)} />
            <Button focusKey="server-confirm" label="Change server" icon={Server} variant="primary" size="lg" onPress={server.forget} />
          </FocusGroup>
        </Dialog>
      ) : null}
    </section>
  );
}

function AboutSection() {
  const info = useSystemInfo();
  const legal = useLegalInfo();
  const [reading, setReading] = useState<{ title: string; markdown: string } | null>(null);
  const operator = legal.data?.operatorName ?? info.data?.name ?? null;
  const doc = (title: string, d: { markdown: string | null; url: string | null } | undefined) => {
    if (!d || (!d.markdown && !d.url)) return <SettingRow label={title} value="Not provided yet" />;
    if (d.markdown)
      return (
        <SettingRow
          label={title}
          value={d.url ? displayUrl(d.url) : ''}
          action="Read"
          onPress={() => setReading({ title, markdown: d.markdown! })}
          testId={`settings-${title === 'Terms of Use' ? 'terms' : 'privacy'}`}
        />
      );
    return <SettingRow label={title} value={displayUrl(d.url!)} />;
  };
  return (
    <section data-testid="settings-about">
      <SectionTitle>About</SectionTitle>
      {operator ? <SettingRow label="Service" value={operator} /> : null}
      {info.data ? <SettingRow label="Server version" value={info.data.version} /> : null}
      <SettingRow label="App version" value={APP_VERSION} />
      {doc('Terms of Use', legal.data?.terms)}
      {doc('Privacy Policy', legal.data?.privacy)}
      {legal.data?.contactEmail ? <SettingRow label="Contact" value={legal.data.contactEmail} /> : null}
      <div className="settings-attribution t-small t-muted">
        <p>{TMDB_NOTICE}</p>
        <p>{TVDB_NOTICE}</p>
      </div>
      {reading ? <ReadDialog title={reading.title} markdown={reading.markdown} onClose={() => setReading(null)} /> : null}
    </section>
  );
}

/** Plain-text rendering of the operator's Markdown (headings, paragraphs, list items; no raw HTML). */
export function markdownBlocks(markdown: string): Array<{ kind: 'h' | 'p' | 'li'; text: string }> {
  const strip = (s: string) =>
    s
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
      .replace(/[*_`~]+/g, '')
      .replace(/<[^>]*>/g, '')
      .trim();
  return markdown
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .flatMap((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return [];
      if (/^#{1,6}\s/.test(lines[0]!)) {
        const [head, ...rest] = lines;
        const out: Array<{ kind: 'h' | 'p' | 'li'; text: string }> = [{ kind: 'h', text: strip(head!.replace(/^#+\s*/, '')) }];
        if (rest.length) out.push({ kind: 'p', text: strip(rest.join(' ')) });
        return out;
      }
      if (lines.every((l) => /^([-*+]|\d+\.)\s/.test(l)))
        return lines.map((l) => ({ kind: 'li' as const, text: strip(l.replace(/^([-*+]|\d+\.)\s+/, '')) }));
      return [{ kind: 'p' as const, text: strip(lines.join(' ')) }];
    })
    .filter((b) => b.text);
}

/** Whether Up / Down scrolls the legal text (true) or moves focus (false: already at that end). Pure. */
export function readTextScrolls(scrollTop: number, clientHeight: number, scrollHeight: number, direction: 'up' | 'down'): boolean {
  if (direction === 'up') return scrollTop > 1;
  return scrollTop + clientHeight < scrollHeight - 1;
}

function ReadDialog({ title, markdown, onClose }: { title: string; markdown: string; onClose: () => void }) {
  const blocks = markdownBlocks(markdown);
  const scrollTarget = useRef<number | null>(null);
  return (
    <Dialog title={title} onClose={onClose} initialFocusKey="read-text" className="read-dialog">
      <Focusable
        focusKey="read-text"
        className="read-text"
        role="document"
        label={title}
        onArrow={(direction) => {
          const el = document.querySelector<HTMLElement>('.read-text');
          if (!el || (direction !== 'down' && direction !== 'up')) return true;
          // Where the text is going (a held key repeats faster than the smooth scroll moves), else where it is.
          const pending = scrollTarget.current;
          const from = pending !== null && Math.abs(pending - el.scrollTop) > 2 ? pending : el.scrollTop;
          // Down scrolls the text; at its end it moves on to Close (otherwise only Back could close the dialog).
          if (!readTextScrolls(from, el.clientHeight, el.scrollHeight, direction)) return true;
          const next = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, from + (direction === 'down' ? 240 : -240)));
          scrollTarget.current = next;
          try {
            el.scrollTo({ top: next, behavior: 'smooth' });
          } catch {
            el.scrollTop = next;
          }
          return false;
        }}
      >
        {blocks.map((b, i) =>
          b.kind === 'h' ? (
            <h3 key={i} className="t-h3">
              {b.text}
            </h3>
          ) : b.kind === 'li' ? (
            <p key={i} className="t-body read-li">
              {`• ${b.text}`}
            </p>
          ) : (
            <p key={i} className="t-body">
              {b.text}
            </p>
          ),
        )}
      </Focusable>
      <FocusGroup className="row dialog-actions" focusKey="read-actions">
        <Button focusKey="read-close" label="Close" variant="primary" onPress={onClose} testId="read-close" />
      </FocusGroup>
    </Dialog>
  );
}
