import { isApiError, usePerson } from '@viaucloudy/app-core';
import { RefreshCw, UserX } from 'lucide-react';
import { useRouter, useScreenFocus } from '../../app/navigation';
import { FocusGroup } from '../../focus/Focusable';
import { ScrollArea } from '../../focus/ScrollArea';
import { paths } from '../../lib/router';
import { Artwork } from '../../ui/Artwork';
import { Button } from '../../ui/Button';
import { ScreenState, Skeleton } from '../../ui/Feedback';
import { CardGrid, gridCardKey } from '../browse/CardGrid';
import { useMyListToggle } from '../browse/useMyListToggle';
import '../browse/browse.css';
import '../title/title.css';
import './person.css';

/** GET /people/{id}: a person and the titles they appear in that this profile may see. */
export function PersonScreen({ personId }: { personId: string }) {
  const person = usePerson(personId);
  const router = useRouter();
  const toggle = useMyListToggle();
  const first = person.data?.titles[0];
  useScreenFocus(first ? gridCardKey('person', first.id) : 'person-back', person.isSuccess || person.isError, person.data ? 'content' : 'error');

  if (person.isError && !person.data) {
    const missing = isApiError(person.error, 'not_found');
    return (
      <div className="screen">
        <ScreenState
          icon={missing ? UserX : RefreshCw}
          title={missing ? 'Nothing to show for this person' : 'This page didn’t load'}
          message={missing ? 'None of their titles are available on this profile.' : 'Check the connection to your server and try again.'}
          actions={
            <FocusGroup className="row" focusKey="person-actions">
              {missing ? null : <Button label="Try again" icon={RefreshCw} variant="primary" size="lg" onPress={() => void person.refetch()} />}
              <Button focusKey="person-back" label="Back" size="lg" onPress={() => router.back() || router.reset('/home')} />
            </FocusGroup>
          }
        />
      </div>
    );
  }

  return (
    <div className="screen page person-page" data-testid="person-screen">
      <header className="person-header">
        <div className="person-header-photo">
          {person.data ? <Artwork imageKey={person.data.profileImage} width={342} fallbackLabel="" /> : <Skeleton width={180} height={180} radius={90} />}
        </div>
        <div>
          {person.data ? <h1 className="t-h1">{person.data.name}</h1> : <Skeleton width={480} height={64} />}
          {person.data ? (
            <p className="t-body t-muted">{`${person.data.titles.length} ${person.data.titles.length === 1 ? 'title' : 'titles'} on this server`}</p>
          ) : null}
        </div>
      </header>
      {person.data ? (
        <ScrollArea className="grid-scroll person-scroll" marginTop={60} marginBottom={80}>
          <CardGrid
            items={person.data.titles}
            columns={5}
            cardWidth={312}
            focusKeyPrefix="person"
            onPress={(item) => router.push(paths.title(item.id))}
            onLongPress={toggle}
            testId="person-titles"
          />
        </ScrollArea>
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(5, 312px)' }}>
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} width={312} height={176} />
          ))}
        </div>
      )}
    </div>
  );
}
