// Search: a field and, under it, a row of tiles for each kind of match the
// server finds, kept when a result is opened and the tab comes back.
import React, {memo, useCallback, useEffect, useMemo, useReducer, useState} from 'react';
import {FlatList, Image, ScrollView, Text, View} from 'react-native';
import type {AppModel} from '../../../app/model';
import {SECTIONS, SearchModel, type Hit, type Section} from '../../../app/search';
import {Field, Focusable, FocusRow} from '../../focus';
import {Icon} from '../../icon';
import {useModel, useStaticModel} from '../../model-context';
import {useNav} from '../../nav';
import {useMusicPlayKey, usePlayKey} from '../../play-key';
import {colors, gutter, sheet} from '../../theme';
import {Tile} from './Tile';
import {useReady} from '../../ready';

/** A SearchModel for the active profile, and the hit to take focus once the kept answer is drawn. */
function useSearch(model: AppModel): {search?: SearchModel; focus?: string} {
  const replica = model.session?.replica;
  // Keyed on who the profile is, not its object, which every /me read replaces.
  const profileId = model.profile?.id;
  const search = useMemo(
    () =>
      replica && profileId
        ? new SearchModel({
            api: model.api,
            replica,
            base: model.base!,
            profileId,
            fail: (c, e) => model.fail(c, e),
          })
        : undefined,
    [model, replica, profileId],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [focus, setFocus] = useState<string>();
  useEffect(() => {
    if (!search) return;
    const off = search.subscribe(redraw);
    search
      .restore()
      .then(() => setFocus(search.takeFocus()))
      .catch((e) => model.fail('search.restore', e));
    return off;
  }, [search, model]);
  return {search, focus};
}

export function SearchScreen() {
  const model = useModel();
  const nav = useNav();
  const {search, focus} = useSearch(model);
  const q = search?.query.trim() ?? '';
  useReady(search && q && search.answered && !search.searching && `search ${q}`);
  const open = useCallback(
    (h: Hit) => {
      search?.opened(h.id);
      nav.push(h.route);
    },
    [search, nav],
  );
  if (!search) return null;
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <View style={styles.search}>
        <View style={styles.glass} pointerEvents="none">
          <Icon name="search" size={48} color={colors.secondary} />
        </View>
        <Field
          testID="search-field"
          style={styles.field}
          value={search.query}
          aria-label="Search"
          accessibilityHint="Movies, shows, music, videos and people"
          placeholder="Movies, shows, music, videos and people"
          onChangeText={(t) => {
            search.type(t);
          }}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>
      {search.error ? <Text style={styles.note}>{search.error}</Text> : null}
      {q && search.searching && !search.answered ? (
        <Text style={styles.note}>Searching…</Text>
      ) : null}
      {q && search.answered && !search.sections.length && !search.searching ? (
        <Text style={styles.note}>{`Nothing matches “${q}”.`}</Text>
      ) : null}
      {search.sections.map((key) => (
        <Row key={key} section={key} hits={search.hits[key]!} focus={focus} open={open} />
      ))}
    </ScrollView>
  );
}

// Memoized: a keystroke draws the field, not every row of results.
const Row = memo(function Row(p: {
  section: Section;
  hits: Hit[];
  focus?: string;
  open: (h: Hit) => void;
}) {
  const plays = usePlayKey({alone: true});
  const music = useMusicPlayKey();
  // Titles, videos, channels, albums and artists play, alone; people have no Play.
  const playKey = (h: Hit) =>
    h.route.name === 'detail'
      ? plays.title(h.id)
      : h.route.name === 'video'
      ? plays.resumable(h.id, !!h.progress && (h.step ?? 0) < 100)
      : h.route.name === 'channel'
      ? plays.channel(h.id)
      : p.section === 'albums'
      ? music.album(h.id)
      : p.section === 'artists'
      ? music.artist(h.id, h.title)
      : undefined;
  const title = SECTIONS.find((s) => s.key === p.section)!.title;
  return (
    <FocusRow>
      <Text style={styles.heading}>{title}</Text>
      {p.section === 'songs' ? (
        <View style={styles.songs}>
          {p.hits.map((h) => (
            <Song key={h.id} hit={h} preferred={h.id === p.focus} play={music.song(h.id)} />
          ))}
        </View>
      ) : (
        <FlatList
          horizontal
          contentContainerStyle={styles.strip}
          data={p.hits}
          keyExtractor={(h) => h.id}
          renderItem={({item}) => (
            <Tile
              title={item.title}
              line={item.line}
              art={item.art}
              shape={item.shape}
              step={item.step}
              progress={item.progress}
              preferred={item.id === p.focus}
              onPlayKey={playKey(item)}
              onPress={() => p.open(item)}
            />
          )}
          showsHorizontalScrollIndicator={false}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={3}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews
        />
      )}
    </FocusRow>
  );
});

/** A song's row: its cover, title and line, lit when focused. It has no page, so Select plays it. */
function Song(p: {hit: Hit; preferred: boolean; play: () => void}) {
  const source = useStaticModel().image(p.hit.art);
  const {hit} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={`${hit.title}, ${hit.line}`}
      hint="Plays it"
      style={styles.song}
      focusedStyle={styles.songFocused}
      onPlayKey={p.play}
      onPress={p.play}>
      {(focused) => (
        <>
          <View style={styles.cover}>
            {source ? (
              <Image
                source={source}
                style={styles.coverImage}
                aria-label={hit.title}
                resizeMode="cover"
              />
            ) : null}
          </View>
          <View style={styles.songText}>
            <Text numberOfLines={1} style={[styles.songTitle, focused && styles.songLit]}>
              {hit.title}
            </Text>
            <Text numberOfLines={1} style={[styles.songLine, focused ? styles.songLitLine : null]}>
              {hit.line}
            </Text>
          </View>
        </>
      )}
    </Focusable>
  );
}

const styles = sheet({
  page: {flex: 1},
  content: {paddingTop: 16, paddingBottom: 160, gap: 32},
  search: {alignSelf: 'center', width: 1000, minHeight: 112, justifyContent: 'center'},
  glass: {position: 'absolute', left: 32, top: 32, zIndex: 1},
  // Vega's text input draws its text at the top and grows with it, so a fixed height, padding and
  // line height center it in the pill.
  field: {
    height: 112,
    paddingVertical: 30,
    lineHeight: 40,
    fontSize: 30,
    color: colors.text,
    borderRadius: 48,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.38)',
    paddingLeft: 112,
    paddingRight: 32,
  },
  note: {color: colors.dim, fontSize: 30, marginHorizontal: gutter},
  heading: {color: colors.text, fontSize: 30, fontWeight: '600', marginLeft: gutter},
  strip: {paddingHorizontal: gutter, paddingVertical: 28},
  songs: {marginHorizontal: gutter, paddingTop: 32, gap: 32},
  song: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 24,
    borderRadius: 20,
  },
  songFocused: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  cover: {
    width: 96,
    height: 96,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.raised,
  },
  coverImage: {width: '100%', height: '100%'},
  songText: {flex: 1},
  songTitle: {color: colors.text, fontSize: 30, fontWeight: '500'},
  songLine: {color: colors.dim, fontSize: 24},
  songLit: {color: colors.ground},
  songLitLine: {color: 'rgba(28,28,30,0.7)'},
});
