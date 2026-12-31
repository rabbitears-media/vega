// The tiles a library tab lists playlists and stations by, and Home's On now
// row shows stations by: a press opens the playlist, or the station's tuning
// screen; Play/Pause on a station on the air tunes in.
import {
  caption,
  onNowFraction,
  onNowName,
  stationKey,
  type Station,
} from '@rabbit-ears/core/stations';
import {join, plural} from '@rabbit-ears/core/format';
import {containerStep} from '@rabbit-ears/core/watched';
import React, {useEffect} from 'react';
import {Text, View} from 'react-native';
import {listCollections} from '../../../app/detail';
import {
  hasPlaylists,
  readPlaylists,
  summary,
  type PlaylistKind,
  type PlaylistSummary,
} from '../../../app/lists';
import {readStations} from '../../../app/lists-stations';
import {Focusable} from '../../focus';
import {Icon, type IconName} from '../../icon';
import {useSessionModel, useStaticModel} from '../../model-context';
import {useNav} from '../../nav';
import {useMusicPlayKey, usePlayKey} from '../../play-key';
import {colors, gutter, type, sheet} from '../../theme';
import {Tile, WatchDot} from '../library/Tile';
import {Art, px, StationIdentity} from './art';
import {useTune} from './tune';
import {useLive, useShownGate} from './use-live';
import {useReady} from '../../ready';

/** A tile's art, as in a grid of six on Android TV; Home's On now row is wider. */
const TILE = 260;
const ON_NOW = 380;

/** A round mark in the art's corner: shared, or smart. */
function Badge(p: {icon: IconName; label: string; color: string}) {
  return (
    <View accessible aria-label={p.label} style={styles.badge}>
      <Icon name={p.icon} size={28} color={p.color} />
    </View>
  );
}

function Badges(p: {shared?: boolean; smart?: boolean; overBar?: boolean}) {
  if (!p.shared && !p.smart) return null;
  return (
    <View style={[styles.badges, p.overBar && styles.badgesOverBar]}>
      {p.smart ? <Badge icon="sparkles" label="Smart" color={colors.dim} /> : null}
      {p.shared ? <Badge icon="users" label="Shared" color={colors.accent} /> : null}
    </View>
  );
}

function PlaylistTile(p: {playlist: PlaylistSummary; preferred?: boolean}) {
  const model = useStaticModel();
  const nav = useNav();
  const plays = usePlayKey();
  const music = useMusicPlayKey();
  const {playlist} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={playlist.name}
      hint="Opens the playlist"
      onPlayKey={(playlist.kind === 'music' ? music : plays).playlist(playlist.id)}
      style={[styles.tile, {width: px(TILE)}]}
      focusedStyle={styles.lift}
      onPress={() => nav.push({name: 'playlist', params: {id: playlist.id}})}>
      {() => (
        <>
          <Art
            model={model}
            url={playlist.imageUrl ?? playlist.posterUrl}
            style={{width: px(TILE), height: px(TILE)}}>
            <WatchDot step={playlist.step} />
            <Badges shared={playlist.shared} smart={playlist.smart} />
          </Art>
          <Text numberOfLines={1} style={styles.name}>
            {playlist.name}
          </Text>
          <Text numberOfLines={1} style={styles.sub}>
            {join(summary(playlist), playlist.ownerName && `Shared by ${playlist.ownerName}`)}
          </Text>
        </>
      )}
    </Focusable>
  );
}

/** The profile's playlists of one kind, as a wrapping grid for a tab's scroller. */
export function PlaylistTiles(p: {kind: PlaylistKind}) {
  const model = useSessionModel();
  const {value} = useLive(
    model,
    (replica, profileId) => readPlaylists(replica, profileId, p.kind),
    ['playlists', 'library'],
    p.kind,
    {watch: () => 'aggregate'},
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
  const model = useSessionModel();
  const nav = useNav();
  const plays = usePlayKey();
  const {value} = useLive(model, listCollections, ['library'], 'collections', {
    watch: () => 'aggregate',
  });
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
            step={containerStep({
              total: c.movieCount,
              watched: c.movieCount - c.unwatchedCount,
              started: c.inProgress,
            })}
            onPlayKey={plays.collection(c.id)}
            onPress={() => nav.push({name: 'collection', params: {id: c.id}})}
          />
        </View>
      ))}
    </View>
  );
}

/** What a tile of the station shows: its own image, else what is on, else its name. */
function stationArt(station: Station): string | undefined {
  return station.imageUrl ?? stationKey(station);
}

/**
 * A station's tile, which has no page: Select and Play/Pause tune in while it is on the air, and
 * Select off the air opens its tuning screen, which says when it is back. On Home's On now row it
 * is named with its kind and shows how far the program on is.
 */
export function StationTile(p: {station: Station; onNow?: boolean; preferred?: boolean}) {
  const model = useStaticModel();
  const nav = useNav();
  const {station, onNow} = p;
  const width = px(onNow ? ON_NOW : TILE);
  const height = station.kind === 'music' ? width : (width * 9) / 16;
  const fraction = onNow ? onNowFraction(station.onAir) : undefined;
  const url = stationArt(station);
  const name = onNow ? onNowName(station) : station.name;
  const lines = caption(station);
  const {tune} = useTune(station);
  const live = station.onAir.status === 'on_air';
  return (
    <Focusable
      preferred={p.preferred}
      onPlayKey={live ? tune : undefined}
      label={onNow ? `${station.kind === 'music' ? 'Listen to' : 'Watch'} ${name}` : name}
      hint="Tunes in"
      style={[styles.tile, {width}]}
      focusedStyle={styles.lift}
      onPress={live ? tune : () => nav.push({name: 'station', params: {id: station.id}})}>
      {() => (
        <>
          <Art model={model} url={url} style={{width, height}}>
            {url ? null : <StationIdentity name={station.name} />}
            {onNow ? (
              <View style={styles.playMark}>
                <Icon name="play-filled" size={40} color="#ffffff" />
              </View>
            ) : null}
            {fraction !== undefined ? (
              <View style={styles.bar}>
                <View style={[styles.barFill, {width: `${fraction * 100}%`}]} />
              </View>
            ) : null}
            <Badges smart={station.smart} overBar={fraction !== undefined} />
          </Art>
          <Text numberOfLines={1} style={styles.name}>
            {name}
          </Text>
          {lines.map((line, i) => (
            <Text
              key={line}
              numberOfLines={1}
              style={[styles.sub, i === 0 && lines.length > 1 && styles.subFirst]}>
              {line}
            </Text>
          ))}
        </>
      )}
    </Focusable>
  );
}

/** The stations of one kind, read again each minute while shown so what is on stays true. */
export function StationTiles(p: {kind: PlaylistKind}) {
  const model = useSessionModel();
  const {value, reload} = useLive(
    model,
    (replica, profileId) =>
      readStations(replica, profileId, {kind: p.kind, zone: model.serverZone}),
    ['stations', 'library', 'playlists'],
    p.kind,
  );
  const gate = useShownGate();
  useEffect(() => {
    const timer = setInterval(() => gate.run(reload), 60000);
    return () => {
      clearInterval(timer);
      gate.drop(reload);
    };
  }, [reload, gate]);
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

const styles = sheet({
  grid: {flexDirection: 'row', flexWrap: 'wrap', paddingLeft: gutter, paddingTop: 20},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  tile: {marginRight: 40, marginBottom: 40},
  cell: {marginBottom: 40},
  // A lift with no fill, as on Android TV; the grid leaves room for it.
  lift: {transform: [{scale: 1.1}]},
  name: {color: colors.text, fontSize: 26, fontWeight: '500', lineHeight: 34, marginTop: 12},
  sub: {color: colors.dim, fontSize: 24, lineHeight: 32},
  subFirst: {color: colors.secondary},
  badges: {position: 'absolute', right: 12, bottom: 12, flexDirection: 'row'},
  badgesOverBar: {bottom: 20},
  badge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  playMark: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 80,
    height: 80,
    marginTop: -40,
    marginLeft: -40,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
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
  const model = useSessionModel();
  const adult = model.profile?.kind === 'adult';
  const {value} = useLive(
    model,
    (replica, profileId) =>
      adult ? Promise.resolve(false) : hasPlaylists(replica, profileId, kind),
    ['playlists', 'library'],
    `offers-${kind}-${adult}`,
  );
  return [
    ...(kind === 'movies' ? (['collections'] as const) : []),
    ...(adult || value ? (['playlists'] as const) : []),
    'stations',
  ];
}

/** A tab's Collections, Playlists or Stations view. */
export function ListViewTiles(p: {view: ListView; kind: PlaylistKind}) {
  if (p.view === 'collections') return <CollectionTiles />;
  return p.view === 'playlists' ? <PlaylistTiles kind={p.kind} /> : <StationTiles kind={p.kind} />;
}
