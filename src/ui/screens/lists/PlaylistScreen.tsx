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
  entryRoute,
  playFrom,
  readEntries,
  readFavorite,
  readPlace,
  readPlayOrder,
  readPlaylist,
  summary,
  type EntryRow,
} from '../../../app/lists';
import {playRoute} from '../../../app/watch';
import {Button, Focusable, FocusRow} from '../../focus';
import {Icon} from '../../icon';
import {StarButton, WatchedButton} from '../../controls';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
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
  const plays = usePlayKey();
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
    const {rows, songs} = await catalog.inOrder(order);
    const at = Math.max(0, rows.indexOf(order[index]));
    await player.play(songs, {start: at, from: playlist.name, playlistId: id, shuffled: shuffle});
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
  const status = watched
    ? 'watched'
    : entries.some((e) => e.status === 'partial' || e.status === 'watched')
    ? 'partial'
    : 'unwatched';
  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <Text numberOfLines={2} style={styles.name}>
          {playlist.name}
        </Text>
        {playlist.smart ? (
          <View accessible aria-label="Smart" style={styles.smart}>
            <Icon name="lucide:sparkles" size={28} />
          </View>
        ) : null}
      </View>
      <Text style={styles.sub}>{summary(playlist)}</Text>
      {playlist.ownerName ? (
        <Text style={styles.sub}>{`Shared by ${playlist.ownerName}`}</Text>
      ) : null}
      <FocusRow style={styles.controls}>
        {order.length ? (
          <Button
            title={play.label}
            icon="lucide:play-filled"
            primary
            preferred
            hint={music ? 'Plays the playlist' : play.span ?? 'Plays the playlist'}
            onPress={() => playAll()}
          />
        ) : null}
        {!music && place?.resumes && play.span ? (
          <Text numberOfLines={1} style={styles.span}>
            {play.span}
          </Text>
        ) : null}
        {order.length ? (
          <Button title="Shuffle" icon="lucide:shuffle" iconOnly onPress={() => playAll(true)} />
        ) : null}
        {!music && marked && order.length ? (
          <WatchedButton
            status={status}
            label={watched ? MARK_UNWATCHED : MARK_WATCHED}
            onPress={() =>
              marks.watched(
                order.map((r) => r.itemId),
                !watched,
              )
            }
          />
        ) : null}
        <StarButton
          on={!!favorite}
          label={favorite ? 'Unstar' : 'Star'}
          hint={favorite ? 'Takes the playlist out of favorites' : 'Adds the playlist to favorites'}
          onPress={() => marks.favorite(id, !favorite)}
        />
      </FocusRow>
      {!music && !playlist.smart && place?.resumes && first ? (
        <FocusRow style={styles.controls}>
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
        </FocusRow>
      ) : null}
    </View>
  );
  return (
    <View style={styles.page}>
      {music ? (
        <View style={styles.chip}>
          <NowPlayingChip />
        </View>
      ) : null}
      <FlatList
        data={entries}
        keyExtractor={(e) => e.id}
        initialNumToRender={10}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews
        updateCellsBatchingPeriod={50}
        contentContainerStyle={styles.content}
        ListHeaderComponent={header}
        ListEmptyComponent={<Text style={styles.sub}>Nothing in this playlist yet.</Text>}
        renderItem={({item}) => (
          <Row
            entry={item}
            current={item.id === current}
            opens={!!entryRoute(item)}
            onPlayKey={music ? () => playEntry(item) : plays.playlistRow(id, item.id)}
            onPress={() => {
              const route = entryRoute(item);
              if (route) nav.push(route);
              else playEntry(item);
            }}
          />
        )}
      />
    </View>
  );
}

function Row(p: {
  entry: EntryRow;
  current: boolean;
  /** Select opens the entry's page, where a song plays. */
  opens: boolean;
  onPlayKey: () => void;
  onPress: () => void;
}) {
  const model = useModel();
  const {entry} = p;
  const wide = entry.kind === 'video' || entry.kind === 'channel';
  const square = entry.kind === 'song' || entry.kind === 'album' || entry.kind === 'artist';
  const size = square
    ? {width: px(96), height: px(96)}
    : wide
    ? {width: px(170), height: px(96)}
    : {width: px(64), height: px(96)};
  return (
    <Focusable
      label={entry.title}
      hint={p.opens ? 'Opens it' : 'Plays from here'}
      onPlayKey={p.onPlayKey}
      onPress={p.onPress}
      style={[styles.row, p.current && styles.rowCurrent]}
      focusedStyle={styles.rowFocused}>
      {(focused) => (
        <>
          <View style={styles.number}>
            {p.current ? (
              <Icon
                name="lucide:play-filled"
                size={28}
                color={focused ? colors.ground : colors.accent}
              />
            ) : (
              <Text style={[styles.numberText, focused && styles.onLight]}>
                {String(entry.position + 1)}
              </Text>
            )}
          </View>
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
            <Text numberOfLines={1} style={[styles.title, focused && styles.onLight]}>
              {entry.title}
            </Text>
            <Text numberOfLines={1} style={[styles.detail, focused && styles.detailOnLight]}>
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
  page: {flex: 1, backgroundColor: colors.ground},
  content: {paddingTop: 80, paddingHorizontal: gutter, paddingBottom: 80},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  header: {marginBottom: 32},
  titleRow: {flexDirection: 'row', alignItems: 'center'},
  name: {color: colors.text, fontSize: 48, fontWeight: '700', lineHeight: 60, flexShrink: 1},
  smart: {
    marginLeft: 16,
    padding: 8,
    borderRadius: 8,
    backgroundColor: colors.tonal,
  },
  sub: {color: colors.dim, fontSize: type.body, marginTop: 6},
  span: {color: colors.secondary, fontSize: 26, maxWidth: 560, marginRight: 24},
  controls: {flexDirection: 'row', alignItems: 'center', marginTop: 28},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 20,
    marginBottom: 12,
  },
  rowCurrent: {backgroundColor: colors.raised},
  // A lit row, as on Android TV: dark content on the light fill.
  rowFocused: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  number: {width: 56, alignItems: 'flex-end', marginRight: 24},
  numberText: {color: colors.secondary, fontSize: type.body},
  thumb: {marginRight: 24, borderRadius: 12},
  text: {flex: 1},
  title: {color: colors.text, fontSize: 30, fontWeight: '500'},
  detail: {color: colors.dim, fontSize: 24, marginTop: 2},
  onLight: {color: colors.ground},
  detailOnLight: {color: 'rgba(28,28,30,0.7)'},
  unwatched: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.accent,
  },
  partial: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 4,
    borderColor: colors.accent,
  },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 8,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  barFill: {height: 8, backgroundColor: colors.accent},
});
