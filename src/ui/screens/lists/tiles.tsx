// The tiles a library tab lists playlists and stations by, and Home's On now
// row shows stations by: a press opens the playlist, or tunes in at the
// station.
import {
  caption,
  onNowFraction,
  onNowName,
  stationKey,
  type Station,
} from '@rabbit-ears/core/stations';
import {plural} from '@rabbit-ears/core/format';
import {watchStatus} from '@rabbit-ears/core/watched';
import React, {useEffect, useState} from 'react';
import {Text, View} from 'react-native';
import {listCollections} from '../../../app/detail';
import {readPlaylists, summary, type PlaylistKind, type PlaylistSummary} from '../../../app/lists';
import {readStations} from '../../../app/lists-stations';
import {Focusable, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, type, sheet} from '../../theme';
import {Tile} from '../library/Tile';
import {Art, px} from './art';
import {useLive} from './use-live';
import {useReady} from '../../ready';

/** A tile's art by the shape of what it holds. */
const SHAPE = {
  movies: {width: 220, height: 330},
  tv: {width: 220, height: 330},
  music: {width: 330, height: 330},
  youtube: {width: 440, height: 248},
} as const;

export function PlaylistTile(p: {playlist: PlaylistSummary; preferred?: boolean}) {
  const model = useModel();
  const nav = useNav();
  const shape = SHAPE[p.playlist.kind];
  const {playlist} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={playlist.name}
      hint="Opens the playlist"
      style={[styles.tile, {width: px(shape.width)}]}
      focusedStyle={styles.tileFocused}
      onPress={() => nav.push({name: 'playlist', params: {id: playlist.id}})}>
      {(focused) => (
        <>
          <Art
            model={model}
            url={playlist.imageUrl ?? playlist.posterUrl}
            style={[
              styles.art,
              {width: px(shape.width), height: px(shape.height)},
              focused && styles.artFocused,
            ]}>
            {playlist.smart || playlist.shared ? (
              <View style={styles.badges}>
                {playlist.shared ? <Text style={styles.badge}>Shared</Text> : null}
                {playlist.smart ? <Text style={styles.badge}>Smart</Text> : null}
              </View>
            ) : null}
          </Art>
          <Text numberOfLines={2} style={[styles.name, focused && styles.nameFocused]}>
            {playlist.name}
          </Text>
          <Text numberOfLines={1} style={styles.sub}>
            {summary(playlist)}
          </Text>
          {playlist.ownerName ? (
            <Text numberOfLines={1} style={styles.sub}>
              {`Shared by ${playlist.ownerName}`}
            </Text>
          ) : null}
        </>
      )}
    </Focusable>
  );
}

/** The profile's playlists of one kind, as a wrapping grid for a tab's scroller. */
export function PlaylistTiles(p: {kind: PlaylistKind}) {
  const model = useModel();
  const {value} = useLive(
    model,
    (replica, profileId) => readPlaylists(replica, profileId, p.kind),
    ['playlists', 'library'],
    p.kind,
  );
  if (!value) return <Text style={styles.empty}>Loading…</Text>;
  if (!value.length) return <Text style={styles.empty}>No playlists yet.</Text>;
  return (
    <View style={styles.grid}>
      {value.map((playlist) => (
        <PlaylistTile key={playlist.id} playlist={playlist} />
      ))}
    </View>
  );
}

/** The movie collections the profile may see, each a poster with its watch dot that opens it. */
export function CollectionTiles() {
  const model = useModel();
  const nav = useNav();
  const {value} = useLive(model, listCollections, ['library', 'watched'], 'collections');
  if (!value) return <Text style={styles.empty}>Loading…</Text>;
  if (!value.length) return <Text style={styles.empty}>No collections yet.</Text>;
  return (
    <View style={styles.grid}>
      {value.map((c) => (
        <View key={c.id} style={styles.cell}>
          <Tile
            title={c.name}
            line={plural(c.movieCount, 'movie')}
            art={c.posterUrl}
            status={watchStatus({
              total: c.movieCount,
              watched: c.movieCount - c.unwatchedCount,
              started: c.inProgress,
            })}
            onPress={() => nav.push({name: 'collection', params: {id: c.id}})}
          />
        </View>
      ))}
    </View>
  );
}

const WIDE = {width: 380, height: 214};
const SQUARE = {width: 250, height: 250};

/** What a tile of the station shows: its own image, else what is on, else its name. */
function stationArt(station: Station): string | undefined {
  return station.imageUrl ?? stationKey(station);
}

/**
 * A station's tile; a press opens it for tuning in. On Home's On now row it
 * is named with its kind and shows how far the program on is.
 */
export function StationTile(p: {station: Station; onNow?: boolean; preferred?: boolean}) {
  const model = useModel();
  const nav = useNav();
  const {station, onNow} = p;
  const shape = station.kind === 'music' ? SQUARE : WIDE;
  const fraction = onNow ? onNowFraction(station.onAir) : undefined;
  const url = stationArt(station);
  const name = onNow ? onNowName(station) : station.name;
  return (
    <Focusable
      preferred={p.preferred}
      label={onNow ? `${station.kind === 'music' ? 'Listen to' : 'Watch'} ${name}` : name}
      hint="Tunes in"
      style={[styles.tile, {width: px(shape.width)}]}
      focusedStyle={styles.tileFocused}
      onPress={() => nav.push({name: 'station', params: {id: station.id}})}>
      {(focused) => (
        <>
          <Art
            model={model}
            url={url}
            style={[
              styles.art,
              {width: px(shape.width), height: px(shape.height)},
              focused && styles.artFocused,
            ]}>
            {url ? null : <Text style={styles.identity}>{station.name}</Text>}
            {fraction !== undefined ? (
              <View style={styles.bar}>
                <View style={[styles.barFill, {width: `${fraction * 100}%`}]} />
              </View>
            ) : null}
            {station.smart ? (
              <View style={styles.badges}>
                <Text style={styles.badge}>Smart</Text>
              </View>
            ) : null}
          </Art>
          <Text numberOfLines={1} style={[styles.name, focused && styles.nameFocused]}>
            {name}
          </Text>
          {caption(station).map((line) => (
            <Text key={line} numberOfLines={1} style={styles.sub}>
              {line}
            </Text>
          ))}
        </>
      )}
    </Focusable>
  );
}

/** The stations of one kind, read again each minute so what is on stays true. */
export function StationTiles(p: {kind: PlaylistKind}) {
  const model = useModel();
  const {value, reload} = useLive(
    model,
    (replica, profileId) => readStations(replica, profileId, {kind: p.kind}),
    ['stations', 'library', 'playlists'],
    p.kind,
  );
  useEffect(() => {
    const timer = setInterval(reload, 60000);
    return () => clearInterval(timer);
  }, [reload]);
  useReady(!!value && `stations ${p.kind}`);
  if (!value) return <Text style={styles.empty}>Loading…</Text>;
  if (!value.length) return <Text style={styles.empty}>No stations yet.</Text>;
  return (
    <View style={styles.grid}>
      {value.map((station) => (
        <StationTile key={station.id} station={station} />
      ))}
    </View>
  );
}

/** Home's On now row: the stations that are on the air or about to be. */
export function useOnNow(): Station[] | undefined {
  const model = useModel();
  const [now] = useState(() => new Date());
  return useLive(
    model,
    (replica, profileId) => readStations(replica, profileId, {now}),
    ['stations', 'library', 'playlists'],
    'on-now',
  ).value;
}

const styles = sheet({
  grid: {flexDirection: 'row', flexWrap: 'wrap', paddingLeft: gutter, paddingTop: 20},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  tile: {marginRight: 28, marginBottom: 40},
  cell: {marginBottom: 40},
  tileFocused: {},
  // The art's border shows focus; a lift would clip at the grid's edge.
  art: {borderWidth: 4, borderColor: 'transparent'},
  artFocused: {borderColor: colors.focus},
  name: {color: colors.secondary, fontSize: type.body, fontWeight: '600', marginTop: 12},
  nameFocused: {color: colors.text},
  sub: {color: colors.secondary, fontSize: type.small, marginTop: 2},
  badges: {position: 'absolute', right: 8, bottom: 8, flexDirection: 'row'},
  badge: {
    color: colors.text,
    backgroundColor: 'rgba(0,0,0,0.7)',
    fontSize: 18,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginLeft: 6,
    overflow: 'hidden',
  },
  identity: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: '700',
    textAlign: 'center',
    padding: 20,
    alignSelf: 'center',
    marginTop: 60,
  },
  bar: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 14,
    height: 8,
    borderRadius: 4,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  barFill: {height: 8, borderRadius: 4, backgroundColor: colors.accent},
  views: {flexDirection: 'row', paddingHorizontal: gutter, paddingTop: 24},
  view: {paddingHorizontal: 24, paddingVertical: 10, borderRadius: 28, marginRight: 8},
  viewOn: {backgroundColor: colors.raised},
  viewFocused: {backgroundColor: colors.focus},
  viewText: {color: colors.secondary, fontSize: type.body, fontWeight: '600'},
  viewTextOn: {color: colors.text},
  viewTextFocused: {color: colors.ground},
});

export type ListView = 'collections' | 'playlists' | 'stations';
export const LIST_VIEW_TITLE: Record<ListView, string> = {
  collections: 'Collections',
  playlists: 'Playlists',
  stations: 'Stations',
};

/**
 * The list views a tab of kind offers after its own: Collections on Movies,
 * Playlists to an adult or a kid once one is shared with them, then Stations.
 */
export function useListViews(kind: PlaylistKind): ListView[] {
  const model = useModel();
  const adult = model.profile?.kind === 'adult';
  const {value} = useLive(
    model,
    (replica, profileId) => (adult ? Promise.resolve([]) : readPlaylists(replica, profileId, kind)),
    ['playlists', 'library'],
    `offers-${kind}-${adult}`,
  );
  return [
    ...(kind === 'movies' ? (['collections'] as const) : []),
    ...(adult || value?.length ? (['playlists'] as const) : []),
    'stations',
  ];
}

/** A tab's Collections, Playlists or Stations view. */
export function ListViewTiles(p: {view: ListView; kind: PlaylistKind}) {
  if (p.view === 'collections') return <CollectionTiles />;
  return p.view === 'playlists' ? <PlaylistTiles kind={p.kind} /> : <StationTiles kind={p.kind} />;
}

/** The views along the top of a library tab, the one showing marked. */
export function ViewTabs<T extends string>(p: {
  options: {key: T; title: string}[];
  selected: T;
  onSelect: (key: T) => void;
}) {
  return (
    <FocusRow style={styles.views}>
      {p.options.map((o) => (
        <Focusable
          key={o.key}
          label={o.title}
          hint={`Shows ${o.title}`}
          onPress={() => p.onSelect(o.key)}
          style={[styles.view, o.key === p.selected && styles.viewOn]}
          focusedStyle={styles.viewFocused}>
          {(focused) => (
            <Text
              style={[
                styles.viewText,
                o.key === p.selected && styles.viewTextOn,
                focused && styles.viewTextFocused,
              ]}>
              {o.title}
            </Text>
          )}
        </Focusable>
      ))}
    </FocusRow>
  );
}
