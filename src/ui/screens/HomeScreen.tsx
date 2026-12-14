// Home: the server's rows for the profile, arranged and brought up to date by
// the replica, drawn at once from the last answer kept.
import {artKey} from '@rabbit-ears/core/artwork';
import type {Schemas} from '@rabbit-ears/core';
import {title as itemTitle} from '@rabbit-ears/core/data';
import React, {useEffect, useMemo, useReducer} from 'react';
import {FlatList, Image, ScrollView, Text, View} from 'react-native';
import {HomeModel, rowName, type HomeRow} from '../../app/home';
import type {AppModel} from '../../app/model';
import {Focusable} from '../focus';
import {useModel} from '../model-context';
import {useNav} from '../nav';
import {colors, gutter, type, sheet} from '../theme';

/** A HomeModel for the active profile, loading again as the replica changes. */
export function useHome(model: AppModel): HomeModel | undefined {
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const home = useMemo(
    () =>
      replica && profileId
        ? new HomeModel({api: model.api, replica, base: model.base!, profileId})
        : undefined,
    [model, replica, profileId],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!home || !replica) return;
    const off = home.subscribe(redraw);
    home.load().catch((e) => model.fail('home.load', e));
    // A burst of commits asks once, for the watch rows alone when only watch states changed.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let whole = false;
    const unsubscribe = replica.subscribe((group) => {
      whole ||= group !== 'watched';
      clearTimeout(timer);
      timer = setTimeout(() => {
        const all = whole;
        whole = false;
        (all ? home.load() : home.reloadWatchRows()).catch((e) => model.fail('home.load', e));
      }, 500);
    });
    return () => {
      off();
      unsubscribe();
      clearTimeout(timer);
    };
  }, [home, replica, model]);
  return home;
}

export function HomeScreen() {
  const model = useModel();
  const home = useHome(model);
  if (!home?.loaded) return <Text style={styles.empty}>Loading…</Text>;
  if (!home.rows.length)
    return <Text style={styles.empty}>Nothing here yet. Add some media on your server.</Text>;
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      {home.rows.map((row, i) => (
        <Row key={`${row.kind}-${row.occasion?.id ?? i}`} row={row} first={i === 0} />
      ))}
    </ScrollView>
  );
}

// A season or an episode out of its show is named by its show.
const title = (e: Schemas['HomeEntry']) =>
  e.item
    ? (e.item.kind === 'episode' || e.item.kind === 'season' ? e.item.showTitle : undefined) ??
      itemTitle(e.item)
    : e.video?.title ?? e.playlist?.name ?? e.collection?.name ?? e.station?.name ?? '';

function Row({row, first}: {row: HomeRow; first: boolean}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowTitle}>{rowName(row)}</Text>
      <FlatList
        horizontal
        data={row.entries}
        keyExtractor={(e, i) =>
          e.item?.id ?? e.video?.id ?? e.playlist?.id ?? e.station?.id ?? String(i)
        }
        renderItem={({item, index}) => <Tile entry={item} preferred={first && index === 0} />}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={3}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews
      />
    </View>
  );
}

function Tile({entry, preferred}: {entry: Schemas['HomeEntry']; preferred: boolean}) {
  const model = useModel();
  const nav = useNav();
  const art = entry.item ? artKey(entry.item) : entry.video?.posterUrl;
  const id = entry.item?.id ?? entry.video?.id;
  const state = entry.watchState;
  const duration = (entry.item?.metadata?.runtimeMinutes ?? 0) * 60000 || entry.video?.durationMs;
  const position = state?.positionMs ?? entry.video?.positionMs ?? 0;
  const progress = duration && position && !state?.watched ? Math.min(1, position / duration) : 0;
  return (
    <Focusable
      preferred={preferred}
      label={title(entry)}
      hint="Opens it"
      focusedStyle={styles.tileFocused}
      style={styles.tile}
      onPress={() => id && nav.push({name: entry.video ? 'video' : 'detail', params: {id}})}>
      {(focused) => (
        <>
          <View style={[styles.poster, focused && styles.posterFocused]}>
            {art ? (
              <Image
                source={{uri: model.url(art), headers: model.auth}}
                style={styles.image}
                aria-label={title(entry)}
                resizeMode="cover"
              />
            ) : null}
            {progress ? <View style={[styles.progress, {width: `${progress * 100}%`}]} /> : null}
          </View>
          <Text numberOfLines={1} style={[styles.caption, focused && styles.captionFocused]}>
            {title(entry)}
          </Text>
        </>
      )}
    </Focusable>
  );
}

const styles = sheet({
  page: {flex: 1},
  content: {paddingBottom: 80},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  row: {marginTop: 36, paddingLeft: gutter},
  rowTitle: {color: colors.text, fontSize: type.heading, fontWeight: '600', marginBottom: 16},
  tile: {width: 220, marginRight: 28},
  // The poster's border shows focus; a lift would clip at the row's edge.
  tileFocused: {},
  poster: {
    width: 220,
    height: 330,
    borderRadius: 10,
    backgroundColor: colors.raised,
    overflow: 'hidden',
    borderWidth: 4,
    borderColor: 'transparent',
  },
  posterFocused: {borderColor: colors.focus},
  image: {width: '100%', height: '100%'},
  progress: {position: 'absolute', left: 0, bottom: 0, height: 8, backgroundColor: colors.accent},
  caption: {color: colors.secondary, fontSize: type.small, marginTop: 10},
  captionFocused: {color: colors.text},
});
