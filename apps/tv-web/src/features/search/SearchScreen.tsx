import { useSearch, useSystemInfo } from '@viaucloudy/app-core';
import { RefreshCw, SearchX } from 'lucide-react';
import { useState } from 'react';
import { useRouter, useScreenFocus, useScreenMemory } from '../../app/navigation';
import { Focusable, FocusGroup } from '../../focus/Focusable';
import { ScrollArea } from '../../focus/ScrollArea';
import { ScrollRow } from '../../focus/ScrollRow';
import { paths } from '../../lib/router';
import { Button } from '../../ui/Button';
import { Skeleton, Spinner } from '../../ui/Feedback';
import { CardGrid } from '../browse/CardGrid';
import { useMyListToggle } from '../browse/useMyListToggle';
import { Keyboard } from '../keyboard/Keyboard';
import { TextField } from '../keyboard/TextField';
import { PersonChip } from '../title/TitleScreen';
import '../browse/browse.css';
import '../title/title.css';
import './search.css';

const COLUMNS = 3;
const CARD_WIDTH = 288;

/**
 * Search as you type (`GET /search`, debounced): the on-screen keyboard on the left, titles, people and
 * suggestions on the right; popular titles before anything is typed. The query survives a visit to a title.
 */
export function SearchScreen({ initialQuery }: { initialQuery: string }) {
  const router = useRouter();
  const memory = useScreenMemory();
  const info = useSystemInfo();
  const toggle = useMyListToggle();
  const [query, setQueryState] = useState(() => memory.get('q') ?? initialQuery);
  const setQuery = (q: string) => {
    setQueryState(q);
    memory.set('q', q);
  };
  const search = useSearch(query, { debounceMs: 300, limit: 30 });
  useScreenFocus('search-kb');

  const data = search.data;
  const trimmed = query.trim();
  const showingPopular = search.debouncedQuery === '';
  const results = data?.results ?? [];
  const people = showingPopular ? [] : (data?.people ?? []);
  const suggestions = showingPopular ? [] : (data?.suggestions ?? []).filter((s) => s.toLowerCase() !== trimmed.toLowerCase()).slice(0, 6);

  return (
    <div className="page search-page" data-testid="search-screen">
      <div className="search-input">
        <TextField label="Search" value={query} placeholder="Titles, people, genres" testId="search-field" />
        <div className="search-keyboard">
          <Keyboard mode="search" value={query} onChange={setQuery} focusKey="search-kb" testId="search-keyboard" />
        </div>
      </div>
      <div className="search-results" aria-live="polite" data-testid="search-results">
        {search.isError && !data ? (
          <div className="search-message">
            <p className="t-body-lg t-muted">Search isn’t answering right now.</p>
            <Button label="Try again" icon={RefreshCw} onPress={() => void search.refetch()} focusKey="search-retry" />
          </div>
        ) : !data ? (
          <ResultsSkeleton />
        ) : (
          <ScrollArea className="search-scroll" marginTop={80} marginBottom={80}>
            <div className="search-heading">
              <h2 className="t-h3">{showingPopular ? `Popular on ${info.data?.name ?? 'ViauCloudy'}` : `Results for “${search.debouncedQuery}”`}</h2>
              {search.isDebouncing || search.isFetching ? <Spinner small label="Searching" /> : null}
            </div>
            {suggestions.length ? (
              <FocusGroup className="row search-suggestions" focusKey="search-suggestions" boundary={['right']}>
                {suggestions.map((s) => (
                  <Focusable key={s} focusKey={`suggest:${s}`} className="chip ring" onEnter={() => setQuery(s)} label={`Search for ${s}`}>
                    {s}
                  </Focusable>
                ))}
              </FocusGroup>
            ) : null}
            {results.length === 0 && !showingPopular ? (
              <div className="search-empty" data-testid="search-empty">
                <SearchX aria-hidden="true" size={56} />
                <p className="t-body-lg">{`No matches for “${search.debouncedQuery}”`}</p>
                <p className="t-body t-muted">Try a shorter word, another spelling, or the name of an actor.</p>
              </div>
            ) : (
              <CardGrid
                items={results}
                columns={COLUMNS}
                cardWidth={CARD_WIDTH}
                focusKeyPrefix="result"
                onPress={(item) => router.push(paths.title(item.id))}
                onLongPress={toggle}
                testId="search-grid"
              />
            )}
            {people.length ? (
              <section className="search-people">
                <h2 className="t-h3">People</h2>
                <div className="scroll-row-clip">
                  <ScrollRow
                    items={people}
                    getKey={(p) => p.id}
                    focusKeyPrefix="search-people"
                    itemWidth={240}
                    gap={32}
                    height={290}
                    viewportWidth={960}
                    label="People"
                    renderItem={(person, _i, focusKey, onFocused) => (
                      <PersonChip person={person} focusKey={focusKey} onFocused={onFocused} onPress={() => router.push(paths.person(person.id))} />
                    )}
                  />
                </div>
              </section>
            ) : null}
          </ScrollArea>
        )}
      </div>
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div aria-busy="true">
      <Skeleton width={420} height={40} />
      <div className="grid" style={{ gridTemplateColumns: `repeat(${COLUMNS}, ${CARD_WIDTH}px)`, marginTop: 32 }}>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i}>
            <Skeleton width={CARD_WIDTH} height={171} />
            <Skeleton width={200} height={26} style={{ marginTop: 14 }} />
          </div>
        ))}
      </div>
    </div>
  );
}
