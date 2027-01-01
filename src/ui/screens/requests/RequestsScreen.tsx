// Requests: Browse, TMDB's rows of titles to ask for or what a search finds, and My requests, the
// profile's own asks with Withdraw. Each title opens its own page, or the library's.
import React, {memo, useEffect, useMemo, useState} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import {
  BrowseModel,
  MineModel,
  NONE_YET,
  SEARCH_PLACEHOLDER,
  STATUS_LABEL,
  captionOf,
  seasonsLine,
  stateOf,
  statusOf,
  titleRoute,
  type DiscoverTitle,
  type MediaRequest,
} from '../../../app/requests';
import {Button, Focusable, FocusRow} from '../../focus';
import {useStaticModel} from '../../model-context';
import {useNav} from '../../nav';
import {Tabs} from '../../controls';
import {colors, gutter, sheet, type} from '../../theme';
import {Art} from '../detail/parts';
import {SearchBox} from '../library/SearchBox';
import {Tile} from '../library/Tile';
import {Offline, STATUS_COLOR, Stat, optionsOf, useFollow, useStore} from './parts';

type Tab = 'browse' | 'mine';

const VIEWS: {key: Tab; title: string}[] = [
  {key: 'browse', title: 'Browse'},
  {key: 'mine', title: 'My requests'},
];

export function RequestsScreen() {
  const model = useStaticModel();
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const [view, setView] = useState<Tab>('browse');
  const browse = useMemo(
    () => new BrowseModel(optionsOf(model)),
    // Keyed on who the profile is, not its object, which every /me read replaces.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, replica, profileId],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const mine = useMemo(() => new MineModel(optionsOf(model)), [model, replica, profileId]);
  useStore(browse);
  useStore(mine);
  // Each view reads as it shows, and again as requests change while it does.
  useEffect(() => {
    if (view === 'browse') browse.refresh();
    else mine.load();
  }, [view, browse, mine]);
  useFollow(model, () => (view === 'browse' ? browse.refresh() : mine.load()));
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <View style={styles.head}>
        <Text style={styles.title}>Requests</Text>
        <Tabs options={VIEWS} selected={view} preferred="browse" onSelect={setView} />
      </View>
      {view === 'browse' ? <Browse model={browse} /> : <Mine model={mine} />}
    </ScrollView>
  );
}

function Browse({model}: {model: BrowseModel}) {
  const nav = useNav();
  const open = (t: DiscoverTitle) => nav.push(titleRoute(t, model.inLibrary));
  const q = model.query.trim();
  return (
    <>
      <SearchBox
        testID="requests-search"
        value={model.query}
        label="Search Requests"
        placeholder={SEARCH_PLACEHOLDER}
        disabled={model.offline}
        onChangeText={(t) => {
          model.type(t);
        }}
      />
      {model.offline ? (
        <View style={styles.note}>
          <Offline onRetry={() => model.refresh()} />
        </View>
      ) : null}
      {model.error && !model.offline ? (
        <Text style={[styles.text, styles.note]}>{model.error}</Text>
      ) : null}
      {q && model.searching && !model.found ? (
        <Text style={[styles.text, styles.note]}>Searching…</Text>
      ) : null}
      {q && model.found && !model.found.movies.length && !model.found.shows.length ? (
        <Text style={[styles.text, styles.note]}>{`Nothing matches “${model.found.q}”.`}</Text>
      ) : null}
      {q && model.found ? (
        <>
          <Titles label="Movies" titles={model.found.movies} open={open} />
          <Titles label="TV" titles={model.found.shows} open={open} />
        </>
      ) : null}
      {!q && !model.rows && !model.error && !model.offline ? (
        <Text style={[styles.text, styles.note]}>Loading…</Text>
      ) : null}
      {!q
        ? model.rows?.map((r) => (
            <Titles key={r.id} label={r.label} titles={r.titles} open={open} />
          ))
        : null}
    </>
  );
}

// Memoized: a keystroke draws the field, not every row of results.
const Titles = memo(function Titles(p: {
  label: string;
  titles: DiscoverTitle[];
  open: (t: DiscoverTitle) => void;
}) {
  if (!p.titles.length) return null;
  return (
    <FocusRow>
      <Text style={styles.heading}>{p.label}</Text>
      <FlatList
        horizontal
        contentContainerStyle={styles.strip}
        data={p.titles}
        keyExtractor={(t) => `${t.kind}-${t.tmdbId}`}
        renderItem={({item}) => {
          const state = stateOf(item);
          return (
            <Tile
              title={item.title}
              line={captionOf(item)}
              art={item.posterUrl}
              badge={state && {text: STATUS_LABEL[state], color: STATUS_COLOR[state]}}
              onPress={() => p.open(item)}
            />
          );
        }}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={3}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews
      />
    </FocusRow>
  );
});

function Mine({model}: {model: MineModel}) {
  return (
    <View style={styles.list}>
      {model.offline ? <Offline onRetry={() => model.load()} /> : null}
      {model.error && !model.offline ? <Text style={styles.text}>{model.error}</Text> : null}
      {model.items && !model.items.length ? <Text style={styles.text}>{NONE_YET}</Text> : null}
      {!model.items && !model.error && !model.offline ? (
        <Text style={styles.text}>Loading…</Text>
      ) : null}
      {model.items?.map((r) => (
        <Request key={r.id} request={r} model={model} />
      ))}
    </View>
  );
}

function Request(p: {request: MediaRequest; model: MineModel}) {
  const nav = useNav();
  const r = p.request;
  const status = statusOf(r.status);
  const seasons = seasonsLine(r);
  return (
    <FocusRow style={styles.request}>
      <Focusable
        label={[r.title, status && STATUS_LABEL[status], captionOf(r), seasons, r.reason]
          .filter(Boolean)
          .join(', ')}
        hint="Opens it"
        style={styles.what}
        focusedStyle={styles.whatLit}
        onPress={() => nav.push(p.model.route(r))}>
        {(lit) => (
          <>
            <Art path={r.posterUrl} label={r.title} style={styles.poster} />
            <View style={styles.text1}>
              <View style={styles.line}>
                <Text numberOfLines={1} style={[styles.name, lit && styles.onLight]}>
                  {r.title}
                </Text>
                {status ? <Stat status={status} /> : null}
              </View>
              <Text style={[styles.sub, lit && styles.subLit]}>{captionOf(r)}</Text>
              {seasons ? <Text style={[styles.sub, lit && styles.subLit]}>{seasons}</Text> : null}
              {r.reason ? (
                <Text style={[styles.sub, lit && styles.subLit]}>
                  <Text style={styles.bold}>Reason </Text>
                  {r.reason}
                </Text>
              ) : null}
            </View>
          </>
        )}
      </Focusable>
      <Button
        title="Withdraw"
        label={`Withdraw ${r.title}`}
        hint="Withdraws your request"
        disabled={p.model.offline}
        onPress={() => p.model.withdraw(r.id)}
      />
    </FocusRow>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  content: {paddingTop: 60, paddingBottom: 160, gap: 32},
  head: {flexDirection: 'row', alignItems: 'center', gap: 56, marginHorizontal: gutter},
  title: {color: colors.text, fontSize: 48, fontWeight: '700'},
  text: {color: colors.dim, fontSize: type.body},
  note: {marginHorizontal: gutter},
  heading: {color: colors.text, fontSize: 30, fontWeight: '600', marginLeft: gutter},
  strip: {paddingHorizontal: gutter, paddingVertical: 28},
  list: {marginHorizontal: gutter, gap: 16},
  request: {flexDirection: 'row', alignItems: 'center', gap: 16},
  what: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 28,
    padding: 12,
    borderRadius: 20,
  },
  whatLit: {backgroundColor: colors.focus, transform: [{scale: 1.02}]},
  poster: {width: 96, height: 144, borderRadius: 12},
  text1: {flex: 1, gap: 4},
  line: {flexDirection: 'row', alignItems: 'center', gap: 20},
  name: {color: colors.text, fontSize: 34, fontWeight: '600', flexShrink: 1},
  onLight: {color: colors.ground},
  sub: {color: colors.dim, fontSize: 26, lineHeight: 34},
  subLit: {color: colors.onLight},
  bold: {fontWeight: '700'},
});
