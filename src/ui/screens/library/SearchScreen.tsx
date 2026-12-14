// Search: a field and, under it, a row of tiles for each kind of match the
// server finds, kept when a result is opened and the tab comes back.
import React, {useEffect, useMemo, useReducer, useState} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import type {AppModel} from '../../../app/model';
import {SECTIONS, SearchModel, type Hit, type Section} from '../../../app/search';
import {Field, Focusable, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, type, sheet} from '../../theme';
import {Tile} from './Tile';
import {useReady} from '../../ready';

/** A SearchModel for the active profile, and the hit to take focus once the kept answer is drawn. */
function useSearch(model: AppModel): {search?: SearchModel; focus?: string} {
  const replica = model.session?.replica;
  const profile = model.profile;
  const search = useMemo(
    () =>
      replica && profile
        ? new SearchModel({
            api: model.api,
            replica,
            base: model.base!,
            profileId: profile.id,
            fail: (c, e) => model.fail(c, e),
          })
        : undefined,
    [model, replica, profile],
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
  if (!search) return null;
  const open = (h: Hit) => {
    search.opened(h.id);
    nav.push(h.route);
  };
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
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

function Row(p: {section: Section; hits: Hit[]; focus?: string; open: (h: Hit) => void}) {
  const title = SECTIONS.find((s) => s.key === p.section)!.title;
  return (
    <FocusRow style={styles.section}>
      <Text style={styles.heading}>{title}</Text>
      {p.section === 'songs' ? (
        <View>
          {p.hits.map((h) => (
            <Focusable
              key={h.id}
              preferred={h.id === p.focus}
              label={`${h.title}, ${h.line}`}
              hint="Opens its album"
              style={styles.song}
              focusedStyle={styles.songFocused}
              onPress={() => p.open(h)}>
              {(focused) => (
                <>
                  <Text numberOfLines={1} style={[styles.songTitle, focused && styles.songLit]}>
                    {h.title}
                  </Text>
                  <Text numberOfLines={1} style={[styles.songLine, focused && styles.songLit]}>
                    {h.line}
                  </Text>
                </>
              )}
            </Focusable>
          ))}
        </View>
      ) : (
        <FlatList
          horizontal
          data={p.hits}
          keyExtractor={(h) => h.id}
          renderItem={({item}) => (
            <Tile
              title={item.title}
              line={item.line}
              art={item.art}
              shape={item.shape}
              status={item.status}
              progress={item.progress}
              preferred={item.id === p.focus}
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
}

const styles = sheet({
  page: {flex: 1},
  content: {paddingBottom: 80},
  field: {
    marginTop: 28,
    marginLeft: gutter,
    width: 1000,
    fontSize: type.heading,
    color: colors.text,
    backgroundColor: colors.raised,
    borderRadius: 12,
    borderWidth: 4,
    borderColor: 'transparent',
    paddingHorizontal: 24,
    paddingVertical: 14,
  },
  note: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  section: {marginTop: 36, paddingLeft: gutter},
  heading: {color: colors.text, fontSize: type.heading, fontWeight: '600', marginBottom: 16},
  song: {
    width: 1200,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
    marginBottom: 8,
    backgroundColor: colors.raised,
  },
  songFocused: {backgroundColor: colors.focus},
  songTitle: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  songLine: {color: colors.secondary, fontSize: type.small},
  songLit: {color: colors.ground},
});
