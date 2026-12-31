// Music: Albums, Artists and Songs, each with the sort, genre and stars the
// profile narrows it by, read from the replica and kept current as it changes.
import {plural} from '@rabbit-ears/core/format';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import {Pager, type Album, type Artist, type Genre, type Page, type Song} from '../../../app/music';
import {Tabs} from '../../controls';
import {Button, FocusRow} from '../../focus';
import {useSessionModel} from '../../model-context';
import {useTabView} from '../../tab-view';
import {colors, gutter, type, sheet} from '../../theme';
import {LIST_VIEW_TITLE, ListViewTiles, useListViews, type ListView} from '../lists/tiles';
import {useWatchChanges} from '../lists/use-live';
import {useMusicPlayer} from './context';
import {useCatalog, useFavorites, useReload} from './hooks';
import {AlbumTile, ArtistTile, TrackRow} from './parts';

type Tab = 'albums' | 'artists' | 'songs';
const TABS: {key: Tab; title: string; noun: string}[] = [
  {key: 'albums', title: 'Albums', noun: 'album'},
  {key: 'artists', title: 'Artists', noun: 'artist'},
  {key: 'songs', title: 'Songs', noun: 'song'},
];

const SORTS: Record<Tab, {key?: string; title: string}[]> = {
  albums: [
    {key: 'added', title: 'Recently added'},
    {title: 'Title'},
    {key: 'artist', title: 'Artist'},
    {key: 'year', title: 'Year'},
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
  const model = useSessionModel();
  const catalog = useCatalog();
  const player = useMusicPlayer();
  const favorites = useFavorites(catalog);
  const [tab, setTab] = useTabView<Tab>('tab', 'albums');
  const [listView, setListView] = useTabView<ListView | undefined>('list', undefined);
  const lists = useListViews('music');
  const [sortAt, setSortAt] = useState<Record<Tab, number>>({albums: 0, artists: 0, songs: 0});
  const [backwardsOn, setBackwardsOn] = useState<Record<Tab, boolean>>({
    albums: false,
    artists: false,
    songs: false,
  });
  const [genres, setGenres] = useState<Genre[]>([]);
  const [genreId, setGenreId] = useState<string>();
  const [starred, setStarred] = useState(false);
  const [list, setList] = useState<{tab?: Tab; items: Row[]; total: number; of?: number}>({
    items: [],
    total: 0,
  });
  const pager = useRef<Pager<Row> | undefined>(undefined);

  const sort = SORTS[tab][sortAt[tab]];
  const backwards = backwardsOn[tab];
  const genre = genres.find((g) => g.id === genreId);
  const filtered = !!genre || starred;
  // A new list starts at the top, not where the last one was scrolled.
  const listKey = `${tab}:${sort?.key}:${backwards}:${genre?.id}:${starred}`;

  const readGenres = useCallback(
    () =>
      catalog?.genres().then((read) => {
        setGenres(read);
        // A pick the library no longer carries goes back to All.
        setGenreId((id) => (read.some((g) => g.id === id) ? id : undefined));
      }) ?? Promise.resolve(),
    [catalog],
  );
  useEffect(() => {
    readGenres().catch((e) => model.fail('music.genres', e));
  }, [readGenres, model]);
  useReload(readGenres, ['library']);

  const show = (p: Pager<Row>, of?: number) => setList({tab, items: p.items, total: p.total, of});

  useEffect(() => {
    if (!catalog) return;
    let live = true;
    const filter = {sort: sort?.key, reversed: backwards, genreId: genre?.id, favorites: starred};
    const fetch = (offset: number) =>
      catalog[tab]({...filter, limit: PAGE, offset}) as Promise<Page<Row>>;
    const p = new Pager<Row>(fetch);
    pager.current = p;
    (async () => {
      const of = filtered ? await catalog.total(tab) : undefined;
      await p.loadMore();
      if (!live) return;
      show(p, of);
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
      : plural(list.total, tabInfo.noun)
    : '';

  const songs = tab === 'songs' ? (list.items as Song[]) : [];
  // The queue is the whole list, so the pages not yet read are read first.
  const play = async (at: number) => {
    const p = pager.current;
    if (!p || !player) return;
    try {
      while (!p.done) await p.loadMore();
    } catch (e) {
      return model.fail('music.more', e);
    }
    if (pager.current === p) show(p, list.of);
    await player.play(p.items as Song[], {start: at, from: 'Songs'});
  };
  const more = () => {
    const p = pager.current;
    if (p && !p.done)
      p.loadMore().then(
        () => show(p, list.of),
        (e) => model.fail('music.more', e),
      );
  };

  const pick = (key: Tab | ListView) => {
    if (key in LIST_VIEW_TITLE) return setListView(key as ListView);
    setListView(undefined);
    setTab(key as Tab);
  };

  return (
    <View style={styles.page}>
      <Tabs
        style={styles.tabs}
        options={[
          ...TABS.map((t) => ({key: t.key as Tab | ListView, title: t.title})),
          ...lists.map((v) => ({key: v as Tab | ListView, title: LIST_VIEW_TITLE[v]})),
        ]}
        selected={listView ?? tab}
        onSelect={pick}
      />
      {listView ? (
        <ScrollView>
          <ListViewTiles view={listView} kind="music" />
        </ScrollView>
      ) : (
        <>
          <FocusRow style={styles.controls}>
            <Text style={styles.count}>{caption}</Text>
            {genres.length ? (
              <Button
                round
                title={`Genre: ${genre?.name ?? 'All'}`}
                hint="Changes the genre"
                onPress={() =>
                  setGenreId(genres[genres.findIndex((g) => g.id === genreId) + 1]?.id)
                }
              />
            ) : null}
            <Button
              round
              title={starred ? 'Starred only' : 'All'}
              hint="Shows only what is starred"
              primary={starred}
              onPress={() => setStarred(!starred)}
            />
            {SORTS[tab].length ? (
              <>
                <Button
                  round
                  title={`Sort: ${sort.title}`}
                  hint="Changes the sort"
                  onPress={() => {
                    setSortAt({...sortAt, [tab]: (sortAt[tab] + 1) % SORTS[tab].length});
                    setBackwardsOn({...backwardsOn, [tab]: false});
                  }}
                />
                <Button
                  round
                  title={backwards ? 'Order: Reversed' : 'Order: Normal'}
                  hint="Reverses the sort"
                  onPress={() => setBackwardsOn({...backwardsOn, [tab]: !backwards})}
                />
              </>
            ) : null}
          </FocusRow>
          {!loaded ? (
            <Text style={styles.empty}>Loading…</Text>
          ) : !list.items.length ? (
            <Text style={styles.empty}>
              {filtered ? 'Nothing matches.' : 'Nothing here yet. Add some music on your server.'}
            </Text>
          ) : tab === 'songs' ? (
            <FlatList
              key={listKey}
              data={songs}
              keyExtractor={(s) => s.id}
              renderItem={({item, index}) => (
                <TrackRow
                  song={item}
                  favorites={favorites}
                  art
                  detail={`${item.artistName} · ${item.albumTitle}`}
                  onPlay={() => play(index)}
                />
              )}
              onEndReached={more}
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
              key={listKey}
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
              onEndReached={more}
              onEndReachedThreshold={1}
              // Rows, not tiles, with numColumns.
              initialNumToRender={3}
              maxToRenderPerBatch={2}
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

const styles = sheet({
  page: {flex: 1},
  tabs: {paddingHorizontal: gutter, paddingTop: 24},
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: gutter,
    marginTop: 24,
  },
  count: {color: colors.secondary, fontSize: type.body, flex: 1},
  empty: {color: colors.dim, fontSize: type.body, marginHorizontal: gutter, marginTop: 48},
  grid: {paddingTop: 32, paddingBottom: 80, paddingLeft: gutter},
  songs: {paddingTop: 16, paddingBottom: 80, paddingHorizontal: gutter},
});
