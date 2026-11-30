import { Compass } from 'lucide-react';
import type { Route } from '../lib/router';
import { Button } from '../ui/Button';
import { ScreenState } from '../ui/Feedback';
import { useRouter, useScreenFocus } from './navigation';
import { DeviceCodeScreen } from '../features/auth/DeviceCodeScreen';
import { EmailSignInScreen } from '../features/auth/EmailSignInScreen';
import { NoMembershipScreen } from '../features/auth/NoMembershipScreen';
import { ProfilesScreen } from '../features/profiles/ProfilesScreen';
import { BrowseShell } from '../features/shell/BrowseShell';
import { HomeScreen } from '../features/browse/HomeScreen';
import { MyListScreen } from '../features/browse/MyListScreen';
import { SearchScreen } from '../features/search/SearchScreen';
import { SettingsScreen } from '../features/settings/SettingsScreen';
import { TitleScreen } from '../features/title/TitleScreen';
import { PersonScreen } from '../features/person/PersonScreen';
import { PlayerScreen } from '../features/player/PlayerScreen';

/** The screen of a route (the session gate has already decided that the viewer may see it). */
export function Screen({ route }: { route: Route }) {
  switch (route.name) {
    case 'signIn':
      return <DeviceCodeScreen />;
    case 'signInEmail':
      return <EmailSignInScreen />;
    case 'noMembership':
      return <NoMembershipScreen />;
    case 'profiles':
      return <ProfilesScreen />;
    case 'home':
      return (
        <BrowseShell section="home">
          <HomeScreen type="all" />
        </BrowseShell>
      );
    case 'shows':
      return (
        <BrowseShell section="shows">
          <HomeScreen type="shows" />
        </BrowseShell>
      );
    case 'movies':
      return (
        <BrowseShell section="movies">
          <HomeScreen type="movies" />
        </BrowseShell>
      );
    case 'search':
      return (
        <BrowseShell section="search">
          <SearchScreen initialQuery={route.query.get('q') ?? ''} />
        </BrowseShell>
      );
    case 'myList':
      return (
        <BrowseShell section="myList">
          <MyListScreen />
        </BrowseShell>
      );
    case 'settings':
      return (
        <BrowseShell section="settings">
          <SettingsScreen />
        </BrowseShell>
      );
    case 'title':
      return <TitleScreen key={route.params.id} titleId={route.params.id!} />;
    case 'person':
      return <PersonScreen key={route.params.id} personId={route.params.id!} />;
    case 'watch':
      return (
        <PlayerScreen
          titleId={route.params.titleId!}
          episodeId={route.query.get('episode')}
          startSeconds={parseStart(route.query.get('t'))}
        />
      );
    case 'server':
    case 'notFound':
      return <NotFound />;
  }
}

function parseStart(value: string | null): number | null {
  if (value === null || value === '') return null;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function NotFound() {
  const router = useRouter();
  useScreenFocus('not-found-home');
  return (
    <div className="screen">
      <ScreenState
        icon={Compass}
        title="This page isn’t here"
        message="It may have moved, or the link was mistyped."
        actions={<Button focusKey="not-found-home" label="Go to Home" variant="primary" size="lg" onPress={() => router.reset('/home')} />}
      />
    </div>
  );
}
