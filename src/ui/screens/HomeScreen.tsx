// Home: the server's rows for the profile, arranged and brought up to date by
// the replica, drawn at once from the last answer kept.
import {artKey} from '@rabbit-ears/core/artwork';
import type {Schemas} from '@rabbit-ears/core';
import {title as itemTitle} from '@rabbit-ears/core/data';
import React, {useEffect, useMemo, useReducer} from 'react';
import {FlatList, ScrollView, Text} from 'react-native';
import {HomeModel, rowName, type HomeRow} from '../../app/home';
import type {AppModel} from '../../app/model';
import {onWatch} from '../../app/watch-changes';
import {useModel} from '../model-context';
import {useNav} from '../nav';
import {colors, gutter, type, sheet} from '../theme';
import {Tile as LibraryTile} from './library/Tile';
import {StationTile} from './lists/tiles';
import {FocusRow} from '../focus';
import {useReady} from '../ready';

/** A HomeModel for the active profile, loading again as the replica changes. */
function useHome(model: AppModel): HomeModel | undefined {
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
    // A burst of commits asks once.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = replica.subscribe((group) => {
      if (group === 'watched' || group === 'progress') return;
      clearTimeout(timer);
      timer = setTimeout(() => home.load().catch((e) => model.fail('home.load', e)), 500);
    });
    // A change to a title Home shows moves its watch rows at once; to any other of the profile's, within a minute.
    const refresh = () => home.reloadWatchRows().catch((e) => model.fail('home.load', e));
    const offWatch = onWatch(replica, {
      shows: (id) => home.shows(id),
      item: refresh,
      aggregate: refresh,
    });
    return () => {
      off();
      unsubscribe();
      offWatch();
      clearTimeout(timer);
    };
  }, [home, replica, model]);
  return home;
}

export function HomeScreen() {
  const model = useModel();
  const home = useHome(model);
  useReady(home?.loaded && 'home');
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
    <FocusRow style={styles.row}>
      <Text style={styles.rowTitle}>{rowName(row)}</Text>
      <FlatList
        horizontal
        data={row.entries}
        keyExtractor={(e, i) =>
          e.item?.id ?? e.video?.id ?? e.playlist?.id ?? e.station?.id ?? String(i)
        }
        renderItem={({item, index}) =>
          item.station ? (
            <StationTile station={item.station} onNow preferred={first && index === 0} />
          ) : (
            <Tile entry={item} preferred={first && index === 0} />
          )
        }
        showsHorizontalScrollIndicator={false}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={3}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews
      />
    </FocusRow>
  );
}

function Tile({entry, preferred}: {entry: Schemas['HomeEntry']; preferred: boolean}) {
  const nav = useNav();
  const id = entry.item?.id ?? entry.video?.id;
  const state = entry.watchState;
  const duration = (entry.item?.metadata?.runtimeMinutes ?? 0) * 60000 || entry.video?.durationMs;
  const position = state?.positionMs ?? entry.video?.positionMs ?? 0;
  return (
    <LibraryTile
      title={title(entry)}
      art={entry.item ? artKey(entry.item) : entry.video?.posterUrl}
      shape={entry.video ? 'wide' : 'poster'}
      progress={duration && position && !state?.watched ? Math.min(1, position / duration) : 0}
      preferred={preferred}
      onPress={() =>
        id
          ? nav.push({name: entry.video ? 'video' : 'detail', params: {id}})
          : entry.playlist && nav.push({name: 'playlist', params: {id: entry.playlist.id}})
      }
    />
  );
}

const styles = sheet({
  page: {flex: 1},
  content: {paddingBottom: 80},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  row: {marginTop: 36, paddingLeft: gutter},
  rowTitle: {color: colors.text, fontSize: type.heading, fontWeight: '600', marginBottom: 16},
});
