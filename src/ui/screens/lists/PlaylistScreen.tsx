// One playlist: its art and name over Play, Shuffle, the watched mark and the
// star, and its entries beside them. A video playlist plays from the
// profile's place in it and marks the row that place is on; a show or album
// is one row, played through the server's play order.
import {MARK_UNWATCHED, MARK_WATCHED} from '@rabbit-ears/core/copy';
import {permute} from '@rabbit-ears/core/shuffle';
import React from 'react';
import {FlatList, Text, View} from 'react-native';
import {
  PlaylistWrites,
  allWatched,
  playFrom,
  readEntries,
  readFavorite,
  readPlace,
  readPlayOrder,
  readPlaylist,
  summary,
  type EntryRow,
} from '../../../app/lists';
import {ALL} from '../../../app/music';
import {playRoute} from '../../../app/watch';
import {Button, Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import type {Params} from '../../routes';
import {colors, gutter, type, sheet} from '../../theme';
import {useMarks} from '../detail/use-detail';
import {useMusicPlayer} from '../music/context';
import {useCatalog} from '../music/hooks';
import {NowPlayingChip} from '../music/parts';
import {Art, px} from './art';
import {useLive} from './use-live';

export function PlaylistScreen({params}: {params: Params}) {
  const model = useModel();
  const nav = useNav();
  const id = params.id;
  const marks = useMarks();
  const player = useMusicPlayer();
  const catalog = useCatalog();
  const {value, reload} = useLive(
    model,
    async (replica, profileId) => {
      const playlist = await readPlaylist(replica, profileId, id);
      if (!playlist) return null;
      const entries = await readEntries(replica, profileId, id);
      const order = await readPlayOrder(replica, profileId, id);
      // Apple TV keeps no place in a music playlist.
      const place =
        playlist.kind === 'music'
          ? undefined
          : await readPlace(
              replica,
              profileId,
              id,
              order.map((r) => r.itemId),
            );
      const favorite = await readFavorite(replica, profileId, id);
      return {playlist, entries, order, place, favorite};
    },
    ['playlists', 'library', 'favorites'],
    id,
    {
      // A smart playlist's rows are chosen by watch states; another's show them.
      watch: (v) => {
        if (!v) return undefined;
        if (v.playlist.smart) return 'aggregate';
        const shown = new Set([id, ...v.order.map((r) => r.itemId)]);
        return (item) => shown.has(item);
      },
    },
  );
  if (value === undefined) return <Text style={styles.empty}>Loading…</Text>;
  if (value === null) return <Text style={styles.empty}>This playlist isn’t available.</Text>;
  const {playlist, entries, order, place} = value;
  const music = playlist.kind === 'music';
  const profileId = model.profile!.id;
  const writes = new PlaylistWrites(model.session!.queue, model.session!.replica, profileId);
  const play = playFrom(
    place,
    order.map((r) => r.title),
  );
  const current = place?.resumes ? order[place.index]?.entryId : undefined;
  const favorite = value.favorite;

  const run = (what: string, work: () => Promise<unknown>) =>
    work()
      .then(reload)
      .catch((e) => model.fail(`lists.${what}`, e, `Couldn’t ${what}.`));

  // Without a position the player resumes the row's title from its watch state.
  const start = (index: number, positionMs?: number) =>
    order[index] &&
    nav.push(
      playRoute({
        id: order[index].itemId,
        playlistId: id,
        index,
        editionId: order[index].editionId,
        positionMs,
      }),
    );
  /** The play order's songs through the app's music player, from row `index`. */
  const playSongs = async (index: number, shuffle = false) => {
    if (!player || !catalog) return;
    const found = await catalog.songs({ids: order.map((r) => r.itemId), limit: ALL});
    const byId = new Map(found.items.map((s) => [s.id, s]));
    const rows = order.filter((r) => byId.has(r.itemId));
    const at = Math.max(0, rows.indexOf(order[index]));
    await player.play(
      rows.map((r) => byId.get(r.itemId)!),
      {start: at, from: playlist.name, playlistId: id, shuffled: shuffle},
    );
    nav.push({name: 'now-playing'});
  };
  const playShuffled = () => {
    const ids = permute([...new Set(order.map((r) => r.itemId))]);
    if (ids.length) nav.push(playRoute({id: ids[0], positionMs: 0, run: ids}));
  };
  const playAll = (shuffle = false) =>
    music ? run('play', () => playSongs(0, shuffle)) : shuffle ? playShuffled() : start(play.index);
  const playEntry = (entry: EntryRow) => {
    const index = order.findIndex((r) => r.entryId === entry.id);
    if (index < 0) return;
    if (music) run('play', () => playSongs(index));
    else start(index);
  };

  const watched = allWatched(entries);
  const marked = entries.some((e) => e.status !== undefined);
  const first = order[0];
  return (
    <View style={styles.page}>
      <View style={styles.summary}>
        <Art
          model={model}
          url={playlist.imageUrl ?? playlist.posterUrl}
          style={music ? styles.coverSquare : styles.cover}
        />
        <Text numberOfLines={2} style={styles.name}>
          {playlist.name}
        </Text>
        {playlist.smart ? <Text style={styles.badge}>Smart</Text> : null}
        <Text style={styles.sub}>{summary(playlist)}</Text>
        {playlist.ownerName ? (
          <Text style={styles.sub}>{`Shared by ${playlist.ownerName}`}</Text>
        ) : null}
        <View style={styles.controls}>
          {order.length ? (
            <Button
              title={play.label}
              preferred
              hint={music ? 'Plays the playlist' : play.span ?? 'Plays the playlist'}
              onPress={() => playAll()}
            />
          ) : null}
          {order.length ? <Button title="Shuffle" onPress={() => playAll(true)} /> : null}
          {!music && marked && order.length ? (
            <Button
              title={watched ? MARK_UNWATCHED : MARK_WATCHED}
              onPress={() =>
                marks.watched(
                  order.map((r) => r.itemId),
                  !watched,
                )
              }
            />
          ) : null}
          <Button
            title={favorite ? 'Unstar' : 'Star'}
            hint={
              favorite ? 'Takes the playlist out of favorites' : 'Adds the playlist to favorites'
            }
            onPress={() => marks.favorite(id, !favorite)}
          />
        </View>
        {!music && !playlist.smart && place?.resumes && first ? (
          <View style={styles.controls}>
            <Button
              title="Start over"
              onPress={() =>
                run('start over', async () => {
                  await writes.moveTo(id, 0, first.itemId, {restart: true});
                  start(0, 0);
                })
              }
            />
            <Button
              title="Skip to next"
              onPress={() => {
                const next = order[place.index + 1];
                return run('skip to the next', () =>
                  writes.moveTo(id, place.index, order[place.index].itemId, {
                    skip: true,
                    landing: next && {index: place.index + 1, itemId: next.itemId},
                  }),
                );
              }}
            />
            <Button
              title="Clear progress"
              onPress={() => run('clear progress', () => writes.clearPlace(id))}
            />
          </View>
        ) : null}
        {!music && place?.resumes && play.span ? (
          <Text style={styles.span}>{play.span}</Text>
        ) : null}
      </View>
      {music ? (
        <View style={styles.chip}>
          <NowPlayingChip />
        </View>
      ) : null}
      <FlatList
        style={styles.list}
        data={entries}
        keyExtractor={(e) => e.id}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews
        updateCellsBatchingPeriod={50}
        ListEmptyComponent={<Text style={styles.sub}>Nothing in this playlist yet.</Text>}
        renderItem={({item}) => (
          <Row entry={item} current={item.id === current} onPress={() => playEntry(item)} />
        )}
      />
    </View>
  );
}

function Row(p: {entry: EntryRow; current: boolean; onPress: () => void}) {
  const model = useModel();
  const {entry} = p;
  const wide = entry.kind === 'video' || entry.kind === 'channel';
  const square = entry.kind === 'song' || entry.kind === 'album' || entry.kind === 'artist';
  const size = square
    ? {width: px(72), height: px(72)}
    : wide
    ? {width: px(128), height: px(72)}
    : {width: px(56), height: px(84)};
  return (
    <Focusable
      label={entry.title}
      hint="Plays from here"
      onPress={p.onPress}
      style={[styles.row, p.current && styles.rowCurrent]}
      focusedStyle={styles.rowFocused}>
      {(focused) => (
        <>
          <Text style={[styles.number, p.current && styles.accent]}>
            {p.current ? '▶' : String(entry.position + 1)}
          </Text>
          <Art model={model} url={entry.posterUrl} style={[styles.thumb, size]}>
            {entry.status === 'unwatched' ? <View style={styles.unwatched} /> : null}
            {entry.status === 'partial' ? <View style={styles.partial} /> : null}
            {entry.progress ? (
              <View style={styles.bar}>
                <View style={[styles.barFill, {width: `${entry.progress * 100}%`}]} />
              </View>
            ) : null}
          </Art>
          <View style={styles.text}>
            <Text
              numberOfLines={1}
              style={[styles.title, p.current && styles.accent, focused && styles.titleFocused]}>
              {entry.title}
            </Text>
            <Text numberOfLines={1} style={styles.detail}>
              {entry.detail}
            </Text>
          </View>
        </>
      )}
    </Focusable>
  );
}

const styles = sheet({
  chip: {position: 'absolute', top: 40, right: gutter},
  page: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.ground,
    paddingTop: 120,
    paddingLeft: gutter,
  },
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  summary: {width: 760, paddingRight: 60},
  cover: {width: 280, height: 420},
  coverSquare: {width: 420, height: 420},
  name: {color: colors.text, fontSize: 64, fontWeight: '700', marginTop: 28},
  badge: {
    color: colors.text,
    backgroundColor: colors.raised,
    fontSize: 22,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 6,
    overflow: 'hidden',
    marginTop: 12,
  },
  sub: {color: colors.secondary, fontSize: type.body, marginTop: 8},
  span: {color: colors.secondary, fontSize: type.small, marginTop: 16},
  controls: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 28},
  list: {flex: 1, paddingRight: gutter},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  rowCurrent: {backgroundColor: 'rgba(245,197,24,0.08)'},
  rowFocused: {borderColor: colors.focus},
  number: {
    color: colors.secondary,
    fontSize: type.body,
    width: 56,
    textAlign: 'right',
    marginRight: 24,
  },
  accent: {color: colors.accent},
  thumb: {marginRight: 24, borderRadius: 8},
  text: {flex: 1},
  title: {color: colors.secondary, fontSize: 32, fontWeight: '600'},
  titleFocused: {color: colors.text},
  detail: {color: colors.secondary, fontSize: type.small, marginTop: 2},
  unwatched: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.accent,
  },
  partial: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 3,
    borderColor: colors.accent,
  },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 6,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  barFill: {height: 6, backgroundColor: colors.accent},
});
