// Music: Albums, Artists and Songs, each with the sort, genre and stars the
// profile narrows it by, read from the replica and kept current as it changes.
import {plural} from '@rabbit-ears/core/format';
import React, {useEffect, useRef, useState} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import {Pager, type Album, type Artist, type Genre, type Song} from '../../../app/music';
import {Focusable, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {colors, gutter, type, sheet} from '../../theme';
import {LIST_VIEW_TITLE, ListViewTiles, useListViews, type ListView} from '../lists/tiles';
import {useWatchChanges} from '../lists/use-live';
import {useMusicPlayer} from './context';
import {useCatalog, useFavorites, useReload} from './hooks';
import {AlbumTile, ArtistTile, NowPlayingChip, TrackRow} from './parts';

type Tab = 'albums' | 'artists' | 'songs';
const TABS: {key: Tab; title: string; noun: string}[] = [
  {key: 'albums', title: 'Albums', noun: 'album'},
  {key: 'artists', title: 'Artists', noun: 'artist'},
  {key: 'songs', title: 'Songs', noun: 'song'},
];

const SORTS: Record<Tab, {key?: string; title: string}[]> = {
  albums: [
    {title: 'Title'},
    {key: 'artist', title: 'Artist'},
    {key: 'year', title: 'Year'},
    {key: 'added', title: 'Recently added'},
  ],
  artists: [],
  songs: [
    {title: 'Title'},
    {key: 'artist', title: 'Artist'},
    {key: 'album', title: 'Album'},
    {key: 'added', title: 'Recently added'},
    {key: 'popular', title: 'Popular'},
  ],
};

/** The grid's columns, each a tile and its gap, across the window at 1920. */
const COLUMNS = 6;
const PAGE = 200;
/** Songs can run to thousands and read on as the list scrolls. */
const MORE_NEAR = 8;

type Row = Album | Artist | Song;

export function Music() {
  const model = useModel();
  const catalog = useCatalog();
  const player = useMusicPlayer();
  const favorites = useFavorites(catalog);
  const [tab, setTab] = useState<Tab>('albums');
  const [listView, setListView] = useState<ListView>();
  const lists = useListViews('music');
  const [sortAt, setSortAt] = useState<Record<Tab, number>>({albums: 0, artists: 0, songs: 0});
  const [backwards, setBackwards] = useState(false);
  const [genres, setGenres] = useState<Genre[]>([]);
  const [genreAt, setGenreAt] = useState(-1);
  const [starred, setStarred] = useState(false);
  const [list, setList] = useState<{tab?: Tab; items: Row[]; total: number; of?: number}>({
    items: [],
    total: 0,
  });
  const pager = useRef<Pager<Row> | undefined>(undefined);

  const sort = SORTS[tab][sortAt[tab]];
  const genre = genres[genreAt];
  const filtered = !!genre || starred;

  useEffect(() => {
    catalog?.genres().then(setGenres, (e) => model.fail('music.genres', e));
  }, [catalog, model]);

  const show = (p: Pager<Row>, of?: number) => setList({tab, items: p.items, total: p.total, of});

  useEffect(() => {
    if (!catalog) return;
    let live = true;
    const filter = {sort: sort?.key, reversed: backwards, genreId: genre?.id, favorites: starred};
    const fetch = (offset: number) =>
      catalog[tab]({...filter, limit: PAGE, offset}) as Promise<{
        items: Row[];
        nextOffset?: number;
        total: number;
      }>;
    const p = new Pager<Row>(fetch);
    pager.current = p;
    (async () => {
      const of = filtered ? await catalog.total(tab) : undefined;
      await p.loadMore();
      if (!live) return;
      show(p, of);
      // Albums and Artists read on to the end so their count is whole.
      if (tab !== 'songs' && !p.done) {
        await p.loadAll();
        if (live) show(p, of);
      }
    })().catch((e) => model.fail('music.load', e));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, tab, sort?.key, backwards, genre?.id, starred, model]);

  const refresh = async () => {
    const p = pager.current;
    if (!p) return;
    await p.refresh();
    if (pager.current === p) show(p, filtered ? await catalog?.total(tab) : undefined);
  };
  useReload(refresh, ['library', 'favorites']);
  // Songs by Popular are ordered by play counts.
  useWatchChanges(
    model.session?.replica,
    tab === 'songs' && sort?.key === 'popular' ? 'aggregate' : undefined,
    () => refresh().catch((e) => model.fail('music.load', e)),
  );

  const tabInfo = TABS.find((t) => t.key === tab)!;
  const loaded = list.tab === tab;
  const caption = loaded
    ? list.of !== undefined
      ? `${list.total.toLocaleString()} of ${list.of.toLocaleString()} ${tabInfo.noun}s`
      : plural(list.total, tabInfo.noun) + (pager.current?.done === false ? '+' : '')
    : '';

  const songs = tab === 'songs' ? (list.items as Song[]) : [];
  const play = (at: number) => player?.play(songs, {start: at, from: 'Songs'});

  return (
    <View style={styles.page}>
      <FocusRow style={styles.header}>
        <FocusRow style={styles.controls}>
          {TABS.map((t) => (
            <Chip
              key={t.key}
              label={t.title}
              on={!listView && t.key === tab}
              hint={`Shows ${t.title}`}
              onPress={() => {
                setListView(undefined);
                setTab(t.key);
              }}
            />
          ))}
          {lists.map((v) => (
            <Chip
              key={v}
              label={LIST_VIEW_TITLE[v]}
              on={v === listView}
              hint={`Shows ${LIST_VIEW_TITLE[v]}`}
              onPress={() => setListView(v)}
            />
          ))}
        </FocusRow>
        <NowPlayingChip />
      </FocusRow>
      {listView ? (
        <ScrollView>
          <ListViewTiles view={listView} kind="music" />
        </ScrollView>
      ) : (
        <>
          <FocusRow style={styles.controls}>
            {SORTS[tab].length ? (
              <>
                <Chip
                  label={`Sort: ${sort.title}`}
                  hint="Changes the sort"
                  onPress={() =>
                    setSortAt({...sortAt, [tab]: (sortAt[tab] + 1) % SORTS[tab].length})
                  }
                />
                <Chip
                  label={backwards ? 'Order: Reversed' : 'Order: Normal'}
                  hint="Reverses the sort"
                  onPress={() => setBackwards(!backwards)}
                />
              </>
            ) : null}
            {genres.length ? (
              <Chip
                label={`Genre: ${genre?.name ?? 'All'}`}
                hint="Changes the genre"
                onPress={() => setGenreAt(genreAt + 1 >= genres.length ? -1 : genreAt + 1)}
              />
            ) : null}
            <Chip
              label={starred ? 'Starred only' : 'All'}
              hint="Shows only what is starred"
              on={starred}
              onPress={() => setStarred(!starred)}
            />
            <Text style={styles.count}>{caption}</Text>
          </FocusRow>
          {!loaded ? (
            <Text style={styles.empty}>Loading…</Text>
          ) : !list.items.length ? (
            <Text style={styles.empty}>
              {filtered ? 'Nothing matches.' : 'Nothing here yet. Add some music on your server.'}
            </Text>
          ) : tab === 'songs' ? (
            <FlatList
              key="songs"
              data={songs}
              keyExtractor={(s) => s.id}
              renderItem={({item, index}) => (
                <TrackRow
                  song={item}
                  favorites={favorites}
                  detail={`${item.artistName} · ${item.albumTitle}`}
                  onPlay={() => play(index)}
                />
              )}
              onEndReached={() => {
                const p = pager.current;
                if (p && !p.done)
                  p.loadMore().then(
                    () => show(p, list.of),
                    (e) => model.fail('music.more', e),
                  );
              }}
              onEndReachedThreshold={MORE_NEAR / 20}
              initialNumToRender={10}
              maxToRenderPerBatch={10}
              updateCellsBatchingPeriod={50}
              removeClippedSubviews
              windowSize={5}
              contentContainerStyle={styles.songs}
            />
          ) : (
            <FlatList
              key={tab}
              numColumns={COLUMNS}
              data={list.items as (Album | Artist)[]}
              keyExtractor={(r) => r.id}
              renderItem={({item}) =>
                tab === 'albums' ? (
                  <AlbumTile album={item as Album} />
                ) : (
                  <ArtistTile artist={item as Artist} />
                )
              }
              initialNumToRender={12}
              maxToRenderPerBatch={12}
              updateCellsBatchingPeriod={50}
              removeClippedSubviews
              windowSize={5}
              contentContainerStyle={styles.grid}
            />
          )}
        </>
      )}
    </View>
  );
}

function Chip(p: {label: string; hint: string; on?: boolean; onPress: () => void}) {
  return (
    <Focusable
      label={p.label}
      hint={p.hint}
      style={styles.chip}
      focusedStyle={styles.chipFocused}
      onPress={p.onPress}>
      {(focused) => (
        <Text style={[styles.chipText, p.on && styles.chipOn, focused && styles.chipTextFocused]}>
          {p.label}
        </Text>
      )}
    </Focusable>
  );
}

const styles = sheet({
  page: {flex: 1, paddingHorizontal: gutter, paddingTop: 24},
  header: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  controls: {flexDirection: 'row', alignItems: 'center', marginTop: 12},
  chip: {
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 32,
    backgroundColor: colors.raised,
    marginRight: 16,
  },
  chipFocused: {backgroundColor: colors.focus},
  chipText: {color: colors.secondary, fontSize: type.body, fontWeight: '600'},
  chipOn: {color: colors.accent},
  chipTextFocused: {color: colors.ground},
  count: {color: colors.secondary, fontSize: type.body, marginLeft: 12},
  empty: {color: colors.secondary, fontSize: type.heading, marginTop: 48},
  grid: {paddingTop: 32, paddingBottom: 80},
  songs: {paddingTop: 24, paddingBottom: 80},
});
