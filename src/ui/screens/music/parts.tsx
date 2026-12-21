// What the music screens are built of: art, tiles, song rows, the bare
// control of a row, and the chip that shows what is playing.
import {clock, plural} from '@rabbit-ears/core/format';
import React, {useState} from 'react';
import {Dimensions, Image, Text, View} from 'react-native';
import type {Album, Artist, Song} from '../../../app/music';
import {Button, Focusable} from '../../focus';
import {Icon, type IconName} from '../../icon';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {useMusicPlayKey} from '../../play-key';
import {colors, type, sheet} from '../../theme';
import {useMusicPlayer, useMusicSelect} from './context';
import type {Favorites} from './hooks';
import {useReady} from '../../ready';

/** A size given at 1920×1080, for a style written inline. */
const px = (n: number) => (n * Dimensions.get('window').width) / 1920;

/** Dark content's secondary text on a row's light focused fill. */
export const LIT_DETAIL = 'rgba(28,28,30,0.7)';

export function Art(p: {
  path?: string;
  size: number;
  round?: boolean;
  label?: string;
  icon?: IconName;
  radius?: number;
}) {
  const source = useModel().image(p.path);
  return (
    <View
      style={[
        styles.art,
        {
          width: px(p.size),
          height: px(p.size),
          borderRadius: p.round ? px(p.size / 2) : px(p.radius ?? 16),
        },
      ]}>
      <Icon name={p.icon ?? 'album'} size={p.size * 0.4} color={colors.dim} />
      {source ? (
        <Image source={source} style={styles.fill} aria-label={p.label} resizeMode="cover" />
      ) : null}
    </View>
  );
}

/** An icon among a row's own: smaller than a Button and unfilled at rest, as Button cannot be. */
export function BareButton(p: {
  icon: IconName;
  label: string;
  hint: string;
  onPress: () => void;
  on?: boolean;
}) {
  return (
    <Focusable
      label={p.label}
      hint={p.hint}
      onPress={p.onPress}
      style={styles.bare}
      focusedStyle={styles.bareFocused}>
      {(focused) => (
        <Icon
          name={p.icon}
          size={36}
          color={focused ? colors.ground : p.on ? colors.accent : colors.secondary}
        />
      )}
    </Focusable>
  );
}

export function AlbumTile(p: {album: Album; caption?: string; preferred?: boolean}) {
  const nav = useNav();
  const plays = useMusicPlayKey();
  return (
    <Focusable
      preferred={p.preferred}
      label={`${p.album.title}, ${p.album.artistName}`}
      hint="Opens the album"
      focusedStyle={styles.tileFocused}
      style={styles.tile}
      onPlayKey={plays.album(p.album.id)}
      onPress={() => nav.push({name: 'album', params: {id: p.album.id}})}>
      {() => (
        <>
          <Art path={p.album.posterUrl} size={220} />
          <Text numberOfLines={1} style={styles.tileTitle}>
            {p.album.title}
          </Text>
          <Text numberOfLines={1} style={styles.caption}>
            {p.caption ?? p.album.artistName}
          </Text>
        </>
      )}
    </Focusable>
  );
}

export function ArtistTile(p: {artist: Artist; preferred?: boolean}) {
  const nav = useNav();
  const plays = useMusicPlayKey();
  const {artist} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={artist.name}
      hint="Opens the artist"
      focusedStyle={styles.tileFocused}
      style={styles.tile}
      onPlayKey={plays.artist(artist.id, artist.name)}
      onPress={() => nav.push({name: 'artist', params: {id: artist.id}})}>
      {() => (
        <>
          <Art path={artist.posterUrl} size={220} round icon="person" />
          <Text numberOfLines={1} style={[styles.tileTitle, styles.center]}>
            {artist.name}
          </Text>
          <Text numberOfLines={1} style={[styles.caption, styles.center]}>
            {plural(artist.albumCount, 'album')}
          </Text>
        </>
      )}
    </Focusable>
  );
}

/** Marks the song that is playing. */
function Bars() {
  return (
    <View style={styles.bars} aria-hidden>
      {[14, 22, 10].map((h) => (
        <View key={h} style={[styles.bar, {height: px(h)}]} />
      ))}
    </View>
  );
}

const duration = (ms?: number) => (ms ? clock(ms / 1000) : '');

/**
 * A song: the row plays on from it and Play/Pause plays it alone, its star follows, and More opens Go to artist
 * and Go to album, less the pages `here` the row is on. `art` shows the
 * album's cover, for a list that mixes albums.
 */
export function TrackRow(p: {
  song: Song;
  favorites: Favorites;
  number?: number;
  detail?: string;
  art?: boolean;
  here?: ('artist' | 'album')[];
  preferred?: boolean;
  onPlay: () => void;
}) {
  const nav = useNav();
  const plays = useMusicPlayKey();
  const {song} = p;
  const playingId = useMusicSelect((s) => (s.active ? s.song?.id : undefined));
  const playing = playingId === song.id;
  const [more, setMore] = useState(false);
  const goes = (['artist', 'album'] as const).filter((x) => !p.here?.includes(x));
  const starred = p.favorites.has(song.id);
  return (
    <View style={styles.row}>
      <Focusable
        preferred={p.preferred}
        label={`${song.title}, ${song.artistName}`}
        hint="Plays it"
        style={styles.line}
        focusedStyle={styles.lineFocused}
        onPlayKey={plays.song(song)}
        onPress={p.onPlay}>
        {(focused) => (
          <>
            <View style={styles.number}>
              {playing ? (
                <Bars />
              ) : (
                <Text style={[styles.numberText, focused && styles.litDetail]}>
                  {p.number ?? ''}
                </Text>
              )}
            </View>
            {p.art ? (
              <View style={styles.cover}>
                <Art path={song.posterUrl} size={80} radius={8} />
              </View>
            ) : null}
            <View style={styles.titles}>
              <Text
                numberOfLines={1}
                style={[
                  styles.songTitle,
                  playing && !focused && styles.playing,
                  focused && styles.rowFocusedText,
                ]}>
                {song.title}
              </Text>
              {p.detail ? (
                <Text numberOfLines={1} style={[styles.caption, focused && styles.litDetail]}>
                  {p.detail}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.time, focused && styles.litDetail]}>
              {duration(song.durationMs)}
            </Text>
          </>
        )}
      </Focusable>
      <BareButton
        icon={starred ? 'starOn' : 'star'}
        label={starred ? 'Starred' : 'Star'}
        hint={starred ? 'Takes the star off' : 'Puts a star on it'}
        on={starred}
        onPress={() => p.favorites.toggle(song.id)}
      />
      {goes.length ? (
        <BareButton
          icon="more"
          label="More"
          hint="Shows where else to go"
          onPress={() => setMore(!more)}
        />
      ) : null}
      {more
        ? goes.map((x) => (
            <Button
              key={x}
              round
              title={`Go to ${x}`}
              hint={`Opens the ${x}`}
              onPress={() =>
                nav.push({
                  name: x,
                  params: {id: x === 'artist' ? song.artistId : song.albumId},
                })
              }
            />
          ))
        : null}
    </View>
  );
}

/** What is playing, which opens Now playing; nothing when nothing is. */
export function NowPlayingChip() {
  const nav = useNav();
  const player = useMusicPlayer();
  const song = useMusicSelect((s) => s.song);
  const active = useMusicSelect((s) => s.active);
  const alert = useMusicSelect((s) => s.alert);
  useReady(!!player && !!song && active && `music ${song.id}`);
  if (!player) return null;
  return (
    <View style={styles.chipBox}>
      {alert ? (
        <Focusable
          label={alert}
          hint="Dismisses this"
          style={styles.alert}
          onPress={() => player.dismissAlert()}>
          {() => <Text style={styles.alertText}>{alert}</Text>}
        </Focusable>
      ) : null}
      {song && active ? (
        <Focusable
          label={`Now playing: ${song.title}, ${song.artistName}`}
          hint="Opens Now playing"
          style={styles.chip}
          focusedStyle={styles.chipFocused}
          onPress={() => nav.push({name: 'now-playing'})}>
          {(focused) => (
            <>
              <Art path={song.posterUrl} size={52} radius={26} />
              <View style={styles.chipText}>
                <Text
                  numberOfLines={1}
                  style={[styles.chipTitle, focused && styles.rowFocusedText]}>
                  {song.title}
                </Text>
                <Text numberOfLines={1} style={[styles.caption, focused && styles.litDetail]}>
                  {song.artistName}
                </Text>
              </View>
              <Bars />
            </>
          )}
        </Focusable>
      ) : null}
    </View>
  );
}

const styles = sheet({
  art: {
    backgroundColor: colors.raised,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: {position: 'absolute', left: 0, top: 0, width: '100%', height: '100%'},
  bare: {
    width: 64,
    height: 64,
    borderRadius: 32,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bareFocused: {backgroundColor: colors.focus, transform: [{scale: 1.05}]},
  tile: {width: 220, marginRight: 40, marginBottom: 36},
  // A lift with no fill, as on Android TV; the grid leaves room for it.
  tileFocused: {transform: [{scale: 1.1}]},
  tileTitle: {color: colors.text, fontSize: 26, fontWeight: '500', lineHeight: 34, marginTop: 12},
  center: {textAlign: 'center'},
  caption: {color: colors.dim, fontSize: 24, lineHeight: 32},
  bars: {flexDirection: 'row', alignItems: 'flex-end', height: 24},
  bar: {width: 5, marginRight: 3, backgroundColor: colors.accent, borderRadius: 2},
  row: {flexDirection: 'row', alignItems: 'center', marginBottom: 4},
  line: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderRadius: 20,
  },
  lineFocused: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  number: {width: 48, alignItems: 'flex-end', marginRight: 32},
  numberText: {color: colors.dim, fontSize: 30},
  cover: {marginRight: 32},
  titles: {flex: 1},
  songTitle: {color: colors.text, fontSize: 30, fontWeight: '500'},
  playing: {color: colors.accent},
  rowFocusedText: {color: colors.ground},
  litDetail: {color: LIT_DETAIL},
  time: {color: colors.dim, fontSize: 26, marginLeft: 32},
  chipBox: {alignItems: 'flex-end'},
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bar,
    borderRadius: 40,
    padding: 10,
    paddingRight: 24,
  },
  chipFocused: {backgroundColor: colors.focus},
  chipText: {marginHorizontal: 16, maxWidth: 300},
  chipTitle: {color: colors.text, fontSize: type.small, fontWeight: '600'},
  alert: {
    backgroundColor: colors.raised,
    borderRadius: 12,
    paddingHorizontal: 24,
    paddingVertical: 12,
    marginBottom: 12,
  },
  alertText: {color: colors.error, fontSize: type.small},
});
