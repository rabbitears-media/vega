// A Movies or TV tab: the profile's titles as a grid of posters under the
// count, Filter and Sort, read from the replica and refreshed as it changes.
import React, {useEffect, useMemo, useReducer, useState} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import {
  AUDIENCES,
  FILTERS,
  LibraryModel,
  SORTS,
  type Audience,
  type ItemKind,
  type Title,
} from '../../../app/library';
import type {AppModel} from '../../../app/model';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
import {useTabView} from '../../tab-view';
import {useWatchChanges} from '../lists/use-live';
import {colors, gutter, type, sheet} from '../../theme';
import {LIST_VIEW_TITLE, ListViewTiles, useListViews, type ListView} from '../lists/tiles';
import {
  Badge,
  Box,
  Chosen,
  Control,
  ControlText,
  Divider,
  Item,
  ItemText,
  Panel,
  Tag,
  faint,
  ink,
} from './Menu';
import {Tile, posterRowOf} from './Tile';
import {Tabs} from '../../controls';
import {FocusRow} from '../../focus';
import {Icon} from '../../icon';

// Android TV's six to a line: six tiles and the gaps between them fill the width between the gutters.
const COLUMNS = 6;
const TILE = 254;
const ROW = posterRowOf(TILE);
// Room above the first row and below the last for a tile's lift.
const LIFT_ROOM = sheet({room: {height: 28}}).room.height;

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

type PickKey = 'genre' | 'audience';
type Menu = 'filter' | 'sort' | PickKey;

/** A filter that takes one value, its Any entry first. */
interface Pick {
  key: PickKey;
  name: string;
  value?: string;
  any: string;
  options: {key: string; title: string}[];
  chosen?: string;
  set: (key?: string) => void;
}

function picksOf(library: LibraryModel): Pick[] {
  const f = library.filters;
  return [
    ...(library.genres.length
      ? [
          {
            key: 'genre' as const,
            name: 'Genre',
            value: library.genres.find((g) => g.id === f.genre)?.name,
            any: 'Any genre',
            options: library.genres.map((g) => ({key: g.id, title: g.name})),
            chosen: f.genre,
            set: (k?: string) => library.pickGenre(k),
          },
        ]
      : []),
    ...(library.offersAudience
      ? [
          {
            key: 'audience' as const,
            name: 'For',
            value: AUDIENCES.find((a) => a.key === f.audience)?.title,
            any: 'Anyone',
            options: AUDIENCES.map((a) => ({key: a.key, title: a.title})),
            chosen: f.audience,
            set: (k?: string) => library.setAudience(k as Audience | undefined),
          },
        ]
      : []),
  ];
}

export function LibraryScreen({params}: {params: {kind?: string}}) {
  const model = useModel();
  const kind: ItemKind = params.kind === 'tv' ? 'show' : 'movie';
  const library = useLibrary(model, kind);
  const nav = useNav();
  const plays = usePlayKey();
  const [menu, setMenu] = useState<Menu>();
  const [back, setBack] = useState<Menu>();
  const [view, setView] = useTabView<'titles' | ListView>('view', 'titles');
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
  const picks = picksOf(library);
  const f = library.filters;
  const active = f.on.length + (f.genre ? 1 : 0) + (f.audience ? 1 : 0);
  const tabs = (
    <Tabs
      style={styles.tabs}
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
        {FILTERS.slice(0, 1).map((x) => (
          <Tag
            key={x.key}
            testID={`library-${x.key}`}
            title={x.title}
            hint={f.on.includes(x.key) ? 'On' : 'Off'}
            on={f.on.includes(x.key)}
            onPress={() => library.toggle(x.key)}
          />
        ))}
        {picks.map((pick) => (
          <View key={pick.key}>
            <Tag
              testID={`library-${pick.key}`}
              title={pick.value ? `${pick.name}: ${pick.value}` : pick.name}
              hint={`Changes ${pick.name}`}
              on={!!pick.value}
              chevron
              preferred={back === pick.key}
              onPress={() => toggle(pick.key)}
            />
            {menu === pick.key ? <PickMenu pick={pick} close={close} /> : null}
          </View>
        ))}
        {FILTERS.length > 1 || picks.length ? (
          <View>
            <Control
              testID="library-filter"
              label={`Filter: ${library.summary}`}
              hint="Changes Filter"
              preferred={back === 'filter'}
              onPress={() => toggle('filter')}>
              {(focused) => (
                <>
                  <Icon name="lucide:list-filter" size={36} color={ink(focused)} />
                  <ControlText color={ink(focused)}>Filter</ControlText>
                  {active ? <Badge count={active} /> : null}
                </>
              )}
            </Control>
            {menu === 'filter' ? (
              <FilterMenu library={library} picks={picks} active={active} close={close} />
            ) : null}
          </View>
        ) : null}
        {active ? (
          <Control
            testID="library-clear"
            label="Clear"
            hint="Turns every filter off"
            onPress={() => library.clear()}>
            {(focused) => <ControlText color={ink(focused, colors.accent)}>Clear</ControlText>}
          </Control>
        ) : null}
        <Text style={styles.caption} numberOfLines={1} testID="library-caption">
          {library.loaded && !library.waiting ? library.caption : ''}
        </Text>
        <View>
          <Control
            testID="library-sort"
            label={`Sort: ${SORTS.find((x) => x.key === library.sort)!.title}`}
            hint="Changes Sort"
            preferred={back === 'sort'}
            onPress={() => toggle('sort')}>
            {(focused) => (
              <>
                <Icon name="lucide:arrow-up-down" size={36} color={ink(focused)} />
                <ControlText color={faint(focused)}>Sort:</ControlText>
                <ControlText color={ink(focused)}>
                  {SORTS.find((x) => x.key === library.sort)!.title}
                </ControlText>
                <Icon name="lucide:chevron-down" size={36} color={ink(focused)} />
              </>
            )}
          </Control>
          {menu === 'sort' ? <SortMenu library={library} close={close} /> : null}
        </View>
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
          columnWrapperStyle={[styles.columns, {height: ROW.height}]}
          contentContainerStyle={styles.grid}
          getItemLayout={(_, row) => ({
            length: ROW.height,
            offset: LIFT_ROOM + ROW.height * row,
            index: row,
          })}
          initialScrollIndex={start > 0 ? Math.floor(start / COLUMNS) : undefined}
          renderItem={({item}) => (
            <Tile
              width={TILE}
              title={item.title}
              line={item.line}
              art={item.poster}
              status={item.status}
              progress={item.progress}
              preferred={item.id === focus}
              onPlayKey={plays.title(item.id)}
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

/** A pick's options, its Any entry first; `back` returns to the menu it was opened from. */
function PickMenu({pick, close, back}: {pick: Pick; close: MenuProps['close']; back?: () => void}) {
  const options = [{key: undefined, title: pick.any}, ...pick.options];
  return (
    <Panel testID="library-menu" onClose={() => (back ? back() : close())}>
      {back ? (
        <Item label={pick.name} hint={`Back to Filter`} onPress={back}>
          {(focused) => (
            <>
              <Icon name="lucide:chevron-left" size={48} color={ink(focused, colors.accent)} />
              <ItemText color={ink(focused, colors.accent)}>{pick.name}</ItemText>
            </>
          )}
        </Item>
      ) : null}
      {options.map((o) => (
        <Item
          key={o.key ?? 'any'}
          preferred={o.key === pick.chosen}
          label={o.title}
          hint={o.key === pick.chosen ? 'Chosen' : 'Chooses it'}
          onPress={() => close(() => pick.set(o.key))}>
          {(focused) => (
            <>
              <ItemText color={ink(focused)}>{o.title}</ItemText>
              {o.key === pick.chosen ? <Chosen /> : null}
            </>
          )}
        </Item>
      ))}
    </Panel>
  );
}

function FilterMenu({library, picks, active, close}: MenuProps & {picks: Pick[]; active: number}) {
  const [picking, setPicking] = useState<PickKey>();
  const pick = picks.find((p) => p.key === picking);
  if (pick) return <PickMenu pick={pick} close={close} back={() => setPicking(undefined)} />;
  const f = library.filters;
  return (
    <Panel testID="library-menu" onClose={() => close()}>
      {FILTERS.map((x, i) => (
        <Item
          key={x.key}
          preferred={i === 0}
          label={x.title}
          hint={f.on.includes(x.key) ? 'Chosen' : 'Chooses it'}
          onPress={() => close(() => library.toggle(x.key))}>
          {(focused) => (
            <>
              <Box on={f.on.includes(x.key)} />
              <ItemText color={ink(focused)}>{x.title}</ItemText>
            </>
          )}
        </Item>
      ))}
      {picks.length ? <Divider /> : null}
      {picks.map((p) => (
        <Item key={p.key} label={p.name} hint={`Opens ${p.name}`} onPress={() => setPicking(p.key)}>
          {(focused) => (
            <>
              <ItemText color={ink(focused)}>{p.name}</ItemText>
              <ControlText color={faint(focused)}>{p.value ?? 'Any'}</ControlText>
              <Icon name="lucide:chevron-right" size={48} color={ink(focused)} />
            </>
          )}
        </Item>
      ))}
      {active ? (
        <>
          <Divider />
          <Item
            label="Clear all"
            hint="Turns every filter off"
            onPress={() => close(() => library.clear())}>
            {(focused) => <ItemText color={ink(focused)}>Clear all</ItemText>}
          </Item>
        </>
      ) : null}
    </Panel>
  );
}

function SortMenu({library, close}: MenuProps) {
  return (
    <Panel testID="library-menu" end onClose={() => close()}>
      {SORTS.map((s) => (
        <Item
          key={s.key}
          preferred={s.key === library.sort}
          label={s.title}
          hint={s.key === library.sort ? 'Chosen' : 'Chooses it'}
          onPress={() => close(() => library.setSort(s.key))}>
          {(focused) => (
            <>
              <ItemText color={ink(focused)}>{s.title}</ItemText>
              {s.key === library.sort ? <Chosen /> : null}
            </>
          )}
        </Item>
      ))}
      <Item
        label="Reverse order"
        hint={library.reversed ? 'Chosen' : 'Chooses it'}
        onPress={() => close(() => library.setReversed(!library.reversed))}>
        {(focused) => (
          <>
            <ItemText color={ink(focused)}>Reverse order</ItemText>
            {library.reversed ? <Chosen /> : null}
          </>
        )}
      </Item>
    </Panel>
  );
}

const styles = sheet({
  page: {flex: 1},
  tabs: {marginHorizontal: gutter, marginTop: 16, paddingVertical: 16},
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: gutter,
    paddingBottom: 8,
    gap: 16,
    zIndex: 10,
  },
  caption: {color: colors.dim, fontSize: type.small, flex: 1, textAlign: 'right', paddingRight: 8},
  empty: {color: colors.dim, fontSize: 30, marginHorizontal: gutter, marginTop: 24},
  grid: {paddingTop: 28, paddingBottom: 160},
  columns: {paddingLeft: gutter},
});
