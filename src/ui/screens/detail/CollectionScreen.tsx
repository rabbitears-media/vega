// A movie collection: its art, name and overview, then its movies in release
// order; Play plays on through it from the profile's place.
import {NEXT_UP} from '@rabbit-ears/core/copy';
import {playFraction} from '@rabbit-ears/core/data';
import {join, plural} from '@rabbit-ears/core/format';
import {clearProgress, moveProgress, place as placeOf} from '@rabbit-ears/core/progress';
import {shuffled} from '@rabbit-ears/core/shuffle';
import {containerStep, countsOf, type WatchStep} from '@rabbit-ears/core/watched';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, Text, View} from 'react-native';
import {collectionPlace, readCollection, type CollectionPage, type Item} from '../../../app/detail';
import {titleLine, yearOf} from '../../../app/library';
import {moreMenu, title as entryTitle, type Entry} from '../../../app/menu';
import {collectionStart} from '../../../app/play-key';
import {
  isFavorite,
  patchStates,
  playRoute,
  readWatchStates,
  stepOf,
  toggled,
  type WatchState,
} from '../../../app/watch';
import {StarButton, WatchedButton} from '../../controls';
import {Button, Focusable, FocusRow} from '../../focus';
import {useSessionModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
import type {Params} from '../../routes';
import {AddToPlaylist} from './AddToPlaylist';
import {WatchDot} from '../library/Tile';
import {Art, Bar, Choices, Message, layout as L} from './parts';
import {useReplicaChanges, useWatchChanges} from '../lists/use-live';
import {useMarks} from './use-detail';

type Place = Awaited<ReturnType<typeof collectionPlace>>;

export function Collection({params}: {params: Params}) {
  const model = useSessionModel();
  const nav = useNav();
  const marks = useMarks();
  const plays = usePlayKey();
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const [page, setPage] = useState<CollectionPage | null>();
  // null until first read.
  const [place, setPlace] = useState<Place | null>(null);
  const [states, setStates] = useState(new Map<string, WatchState>());
  const [favorite, setFavorite] = useState(false);
  const [overlay, setOverlay] = useState<'more' | 'add'>();
  const focusAt = useRef<number>(undefined);
  const id = params.id;

  const load = useCallback(async () => {
    if (!replica || !profileId) return;
    const read = await readCollection(replica, profileId, id);
    setPage(read ?? null);
    if (!read) return;
    setStates(
      await readWatchStates(
        replica,
        profileId,
        read.movies.map((m) => m.id),
      ),
    );
    setFavorite(await isFavorite(replica, profileId, id));
  }, [replica, profileId, id]);
  // Only the server keeps the place, which moves as its movies are watched.
  const readPlace = useCallback(async () => {
    if (profileId) setPlace(await collectionPlace(model.api, profileId, id));
  }, [model, profileId, id]);

  useEffect(() => {
    load().catch((e) => {
      model.fail('collection.load', e);
      setPage(null);
    });
    readPlace();
  }, [load, readPlace, model]);
  const fail = (e: unknown) => model.fail('collection.load', e);
  useReplicaChanges(replica, ['library'], () => load().catch(fail));
  useReplicaChanges(
    replica,
    ['favorites'],
    () => replica && profileId && isFavorite(replica, profileId, id).then(setFavorite, fail),
  );

  useWatchChanges(
    replica,
    page ? (item) => item === id || page.movies.some((m) => m.id === item) : undefined,
    (ids) => {
      readPlace();
      if (!ids) return load().catch((e) => model.fail('collection.load', e));
      const mine = ids.filter((item) => page?.movies.some((m) => m.id === item));
      if (replica && profileId && mine.length)
        patchStates(replica, profileId, states, mine).then(setStates, (e) =>
          model.fail('collection.load', e),
        );
    },
  );

  if (page === undefined) return <Message text="Loading…" />;
  if (page === null) {
    focusAt.current = undefined;
    return <Message text="Not available" />;
  }
  const {collection, movies} = page;
  const ctx = {api: model.api, profile: {id: profileId!}};
  const container = {kind: 'collection' as const, id};
  const {resumes, index} = collectionStart(place ?? undefined, movies.length);
  // Focus lands on the place as first read, as Apple's default focus: one that moves later moves
  // no focus.
  if (place !== null) focusAt.current ??= index;
  const step = containerStep(countsOf(movies, states));
  const play = (at: number, from?: number) => {
    const movie = movies[at];
    if (!movie) return;
    nav.push(
      playRoute({
        id: movie.id,
        collectionId: id,
        index: at,
        positionMs: from ?? (at === index && resumes ? states.get(movie.id)?.positionMs ?? 0 : 0),
      }),
    );
  };
  const sections = moreMenu({
    subject: 'collection',
    adult: model.profile?.kind === 'adult',
    hasProgress: resumes,
  });
  const perform = async (e: Entry) => {
    setOverlay(undefined);
    try {
      if (e.kind === 'addToPlaylist') return setOverlay('add');
      if (e.kind === 'startOverProgress' && movies[0]) {
        await moveProgress(ctx, container, {index: 0, itemId: movies[0].id, restart: true});
        play(0, 0);
      } else if (e.kind === 'skipToNext' && place && movies[place.index])
        await moveProgress(ctx, container, {
          index: place.index,
          itemId: movies[place.index].id,
          skip: true,
        });
      else if (e.kind === 'clearProgress') await clearProgress(ctx, container);
      // A place moved here takes focus with it.
      if (e.kind === 'skipToNext' || e.kind === 'clearProgress') focusAt.current = undefined;
      await readPlace();
    } catch (err) {
      model.fail('collection.progress', err, 'Couldn’t reach your server.');
    }
  };
  // An overlay, or Not available, covers the rows; drawn again, they take the place then.
  if (overlay) focusAt.current = undefined;
  if (overlay === 'more')
    return (
      <Choices
        title="More"
        onClose={() => setOverlay(undefined)}
        rows={sections
          .flat()
          .map((e, i) => ({key: String(i), title: entryTitle(e), onPress: () => perform(e)}))}
      />
    );
  if (overlay === 'add')
    return (
      <AddToPlaylist
        target={{kind: 'movies', collectionId: id}}
        onClose={() => setOverlay(undefined)}
      />
    );
  return (
    <FlatList
      style={L.page}
      contentContainerStyle={L.content}
      initialNumToRender={Math.max(12, index + 1)}
      windowSize={5}
      removeClippedSubviews
      maxToRenderPerBatch={8}
      updateCellsBatchingPeriod={50}
      data={movies}
      keyExtractor={(m: Item) => m.id}
      ListHeaderComponent={
        <View style={L.stack}>
          <View style={L.head}>
            <Art path={collection.posterUrl} label={collection.name} style={L.posterCollection} />
            <View style={L.info}>
              <Text numberOfLines={2} style={L.name}>
                {collection.name}
              </Text>
              <Text style={L.facts}>{plural(collection.movieCount, 'movie')}</Text>
            </View>
          </View>
          <FocusRow style={L.controls}>
            {movies.length ? (
              <>
                <Button
                  primary
                  icon="play-filled"
                  title={resumes ? 'Resume' : 'Play'}
                  onPress={() => play(index)}
                />
                <Text numberOfLines={1} style={L.span}>
                  {`${index + 1} of ${movies.length} · ${
                    movies[index].metadata?.title ?? movies[index].parsedTitle
                  }`}
                </Text>
              </>
            ) : null}
            {movies.some((m) => !m.unavailable) ? (
              <Button
                iconOnly
                icon="shuffle"
                title="Shuffle"
                onPress={() => {
                  const run = shuffled(movies.filter((m) => !m.unavailable));
                  nav.push(playRoute({id: run[0].id, positionMs: 0, run: run.map((m) => m.id)}));
                }}
              />
            ) : null}
            <WatchedButton
              step={step}
              onPress={() =>
                marks.watched(
                  movies.map((m) => m.id),
                  toggled(step),
                )
              }
            />
            <StarButton on={favorite} onPress={() => marks.favorite(id, !favorite)} />
            {sections.length ? (
              <Button
                iconOnly
                round
                icon="ellipsis"
                title="More"
                onPress={() => setOverlay('more')}
              />
            ) : null}
          </FocusRow>
          {collection.overview ? (
            <Text numberOfLines={4} style={L.overview}>
              {collection.overview}
            </Text>
          ) : null}
          {resumes && place ? <Text style={L.facts}>{placeOf(place)}</Text> : null}
        </View>
      }
      renderItem={({item, index: i}) => (
        <MovieRow
          movie={item}
          preferred={i === (focusAt.current ?? index)}
          current={i === index}
          step={stepOf(states.get(item.id))}
          progress={playFraction(item, states)}
          line={join(
            titleLine(
              'movie',
              item.metadata?.runtimeMinutes,
              yearOf(item.parsedYear ?? null, item.metadata?.releaseDate),
            ),
            resumes && i === index && NEXT_UP,
          )}
          onPlayKey={plays.collectionRow(id, item.id)}
          onPress={() => nav.push({name: 'detail', params: {id: item.id}})}
        />
      )}
    />
  );
}

/** A movie of the collection: its square art with the watch marks over it, its title and its line. */
function MovieRow(p: {
  movie: Item;
  preferred: boolean;
  current: boolean;
  step: WatchStep;
  progress?: number;
  line: string;
  onPlayKey: () => void;
  onPress: () => void;
}) {
  const title = p.movie.metadata?.title ?? p.movie.parsedTitle;
  return (
    <Focusable
      preferred={p.preferred}
      label={title}
      hint="Opens it"
      focusedStyle={L.episodeOn}
      style={[L.mediaRow, p.current && L.episodeCurrent]}
      onPlayKey={p.onPlayKey}
      onPress={p.onPress}>
      {(focused) => (
        <>
          <View>
            <Art path={p.movie.posterUrl} style={L.rowArt} />
            <WatchDot step={p.step} />
            <Bar value={p.progress} />
          </View>
          <View style={L.mediaText}>
            <Text numberOfLines={1} style={[L.episodeTitle, focused && L.episodeTextOn]}>
              {title}
            </Text>
            <Text numberOfLines={1} style={[L.episodeLine, focused && L.episodeLineOn]}>
              {p.line}
            </Text>
          </View>
        </>
      )}
    </Focusable>
  );
}
