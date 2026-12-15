// A Movies or TV tab: the profile's titles as a grid of posters under the
// count, Filter and Sort, read from the replica and refreshed as it changes.
import React, {useEffect, useMemo, useReducer, useState} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import {
  AUDIENCES,
  FILTERS,
  LibraryModel,
  SORTS,
  type ItemKind,
  type Title,
} from '../../../app/library';
import type {AppModel} from '../../../app/model';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {useWatchChanges} from '../lists/use-live';
import {colors, gutter, type, sheet} from '../../theme';
import {
  LIST_VIEW_TITLE,
  ListViewTiles,
  ViewTabs,
  useListViews,
  type ListView,
} from '../lists/tiles';
import {Chip, Heading, Option, Panel} from './Menu';
import {Tile, posterRow} from './Tile';
import {FocusRow} from '../../focus';

const COLUMNS = 7;

/** A LibraryModel for the active profile, loading again as the replica changes. */
function useLibrary(model: AppModel, kind: ItemKind): LibraryModel | undefined {
  const replica = model.session?.replica;
  const profile = model.profile;
  const library = useMemo(
    () =>
      replica && profile
        ? new LibraryModel({replica, profileId: profile.id, kind, adult: profile.kind === 'adult'})
        : undefined,
    [replica, profile, kind],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!library || !replica) return;
    const off = library.subscribe(redraw);
    const load = () => library.load().catch((e) => model.fail('library.load', e));
    load();
    // A burst of commits loads once.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = replica.subscribe((group) => {
      if (group !== 'library' && group !== 'favorites') return;
      clearTimeout(timer);
      timer = setTimeout(load, 500);
    });
    return () => {
      off();
      unsubscribe();
      clearTimeout(timer);
    };
  }, [library, replica, model]);
  // What derives from watch states across the list reads again within a minute; the rest patches the titles named.
  useWatchChanges(
    replica,
    library && (library.dependsOnWatch ? 'aggregate' : (id) => library.has(id)),
    (ids) => {
      (library?.dependsOnWatch ? library.load() : library?.patchWatch(ids))?.catch((e) =>
        model.fail('library.load', e),
      );
    },
  );
  return library;
}

type Menu = 'filter' | 'sort';

export function LibraryScreen({params}: {params: {kind?: string}}) {
  const model = useModel();
  const kind: ItemKind = params.kind === 'tv' ? 'show' : 'movie';
  const library = useLibrary(model, kind);
  const nav = useNav();
  const [menu, setMenu] = useState<Menu>();
  const [back, setBack] = useState<Menu>();
  const [view, setView] = useState<'titles' | ListView>('titles');
  const lists = useListViews(params.kind === 'tv' ? 'tv' : 'movies');
  // Read once: the title opened before this tab was taken down.
  const [focus] = useState(() => library?.takeFocus());
  if (!library) return null;
  const close = (then?: () => void) => {
    setBack(menu);
    setMenu(undefined);
    then?.();
  };
  const toggle = (which: Menu) => {
    setBack(undefined);
    setMenu(menu === which ? undefined : which);
  };
  const shown = library.shown;
  const start = focus ? shown.findIndex((t) => t.id === focus) : -1;
  const tabs = (
    <ViewTabs
      options={[
        {key: 'titles' as const, title: kind === 'movie' ? 'Movies' : 'Shows'},
        ...lists.map((key) => ({key, title: LIST_VIEW_TITLE[key]})),
      ]}
      selected={view}
      onSelect={setView}
    />
  );
  if (view !== 'titles')
    return (
      <View style={styles.page}>
        {tabs}
        <ScrollView>
          <ListViewTiles view={view} kind={params.kind === 'tv' ? 'tv' : 'movies'} />
        </ScrollView>
      </View>
    );
  return (
    <View style={styles.page}>
      {tabs}
      <FocusRow style={styles.bar}>
        <Text style={styles.caption} testID="library-caption">
          {library.loaded && !library.waiting ? library.caption : ''}
        </Text>
        <Chip
          testID="library-filter"
          name="Filter"
          value={library.summary}
          preferred={back === 'filter'}
          onPress={() => toggle('filter')}
        />
        <Chip
          testID="library-sort"
          name="Sort"
          value={SORTS.find((s) => s.key === library.sort)!.title}
          preferred={back === 'sort'}
          onPress={() => toggle('sort')}
        />
        {menu === 'filter' ? <FilterMenu library={library} close={close} /> : null}
        {menu === 'sort' ? <SortMenu library={library} close={close} /> : null}
      </FocusRow>
      {!library.loaded ? (
        <Text style={styles.empty}>Loading…</Text>
      ) : library.waiting ? (
        <Text style={styles.empty}>Getting your library…</Text>
      ) : shown.length === 0 ? (
        <Text style={styles.empty}>
          {kind === 'movie' ? 'No movies match.' : 'No shows match.'}
        </Text>
      ) : (
        <FlatList
          // A new list starts at the top, not where the last one was scrolled.
          key={`${library.sort}${library.reversed}${library.summary}`}
          data={shown}
          numColumns={COLUMNS}
          keyExtractor={(t) => t.id}
          columnWrapperStyle={[styles.columns, {height: posterRow.height}]}
          getItemLayout={(_, row) => ({
            length: posterRow.height,
            offset: posterRow.height * row,
            index: row,
          })}
          initialScrollIndex={start > 0 ? Math.floor(start / COLUMNS) : undefined}
          renderItem={({item}) => (
            <Tile
              title={item.title}
              line={item.line}
              art={item.poster}
              status={item.status}
              progress={item.progress}
              preferred={item.id === focus}
              onPress={() => open(item)}
            />
          )}
          showsVerticalScrollIndicator={false}
          initialNumToRender={COLUMNS * 3}
          maxToRenderPerBatch={COLUMNS * 2}
          windowSize={5}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews
        />
      )}
    </View>
  );

  function open(t: Title) {
    library!.opened(t.id);
    nav.push({name: 'detail', params: {id: t.id}});
  }
}

interface MenuProps {
  library: LibraryModel;
  close: (then?: () => void) => void;
}

function FilterMenu({library, close}: MenuProps) {
  const f = library.filters;
  const any = f.on.length > 0 || !!f.genre || !!f.audience;
  return (
    <Panel onClose={() => close()}>
      {any ? (
        <Option preferred title="Clear all" onPress={() => close(() => library.clear())} />
      ) : null}
      {FILTERS.map((x, i) => (
        <Option
          key={x.key}
          preferred={!any && i === 0}
          title={x.title}
          selected={f.on.includes(x.key)}
          onPress={() => close(() => library.toggle(x.key))}
        />
      ))}
      {library.offersAudience ? (
        <>
          <Heading>For</Heading>
          <Option
            title="Anyone"
            selected={!f.audience}
            onPress={() => close(() => library.setAudience(undefined))}
          />
          {AUDIENCES.map((a) => (
            <Option
              key={a.key}
              title={a.title}
              selected={f.audience === a.key}
              onPress={() => close(() => library.setAudience(a.key))}
            />
          ))}
        </>
      ) : null}
      {library.genres.length ? (
        <>
          <Heading>Genre</Heading>
          <Option
            title="Any genre"
            selected={!f.genre}
            onPress={() => close(() => library.pickGenre(undefined))}
          />
          {library.genres.map((g) => (
            <Option
              key={g.id}
              title={g.name}
              selected={f.genre === g.id}
              onPress={() => close(() => library.pickGenre(g.id))}
            />
          ))}
        </>
      ) : null}
    </Panel>
  );
}

function SortMenu({library, close}: MenuProps) {
  return (
    <Panel onClose={() => close()}>
      {SORTS.map((s) => (
        <Option
          key={s.key}
          preferred={s.key === library.sort}
          title={s.title}
          selected={s.key === library.sort}
          onPress={() => close(() => library.setSort(s.key))}
        />
      ))}
      <Option
        title="Reverse order"
        selected={library.reversed}
        onPress={() => close(() => library.setReversed(!library.reversed))}
      />
    </Panel>
  );
}

const styles = sheet({
  page: {flex: 1},
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginHorizontal: gutter,
    marginTop: 28,
    marginBottom: 24,
    zIndex: 10,
  },
  caption: {color: colors.secondary, fontSize: type.body, flex: 1},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  columns: {paddingLeft: gutter},
});
