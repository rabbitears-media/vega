// What the music screens are built of: art, tiles, song rows and the chip
// that shows what is playing.
import {clock, plural} from '@rabbit-ears/core/format';
import React, {useState} from 'react';
import {Dimensions, Image, Text, View} from 'react-native';
import type {Album, Artist, Song} from '../../../app/music';
import {Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, type, sheet} from '../../theme';
import {useMusicPlayer, useMusicSelect} from './context';
import type {Favorites} from './hooks';
import {useReady} from '../../ready';

/** A size given at 1920×1080, for a style written inline. */
export const px = (n: number) => (n * Dimensions.get('window').width) / 1920;

export function Art(p: {
  path?: string;
  size: number;
  round?: boolean;
  label?: string;
  glyph?: string;
}) {
  const model = useModel();
  return (
    <View
      style={[
        styles.art,
        {width: px(p.size), height: px(p.size), borderRadius: p.round ? px(p.size / 2) : px(12)},
      ]}>
      <Text style={styles.glyph}>{p.glyph ?? '♪'}</Text>
      {p.path ? (
        <Image
          source={{uri: model.url(p.path), headers: model.auth}}
          style={styles.fill}
          aria-label={p.label}
          resizeMode="cover"
        />
      ) : null}
    </View>
  );
}

export function AlbumTile(p: {album: Album; caption?: string; preferred?: boolean}) {
  const nav = useNav();
  return (
    <Focusable
      preferred={p.preferred}
      label={`${p.album.title}, ${p.album.artistName}`}
      hint="Opens the album"
      focusedStyle={styles.tileFocused}
      style={styles.tile}
      onPress={() => nav.push({name: 'album', params: {id: p.album.id}})}>
      {(focused) => (
        <>
          <View style={[styles.frame, focused && styles.frameFocused]}>
            <Art path={p.album.posterUrl} size={220} />
          </View>
          <Text numberOfLines={2} style={[styles.tileTitle, focused && styles.textFocused]}>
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
  const {artist} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={artist.name}
      hint="Opens the artist"
      focusedStyle={styles.tileFocused}
      style={styles.tile}
      onPress={() => nav.push({name: 'artist', params: {id: artist.id}})}>
      {(focused) => (
        <>
          <View style={[styles.frame, styles.round, focused && styles.frameFocused]}>
            <Art path={artist.posterUrl} size={220} round glyph="☺" />
          </View>
          <Text
            numberOfLines={1}
            style={[styles.tileTitle, styles.center, focused && styles.textFocused]}>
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
export function Bars() {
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
 * A song: the row plays it, its star follows, and More opens Go to artist
 * and Go to album, less the pages `here` the row is on.
 */
export function TrackRow(p: {
  song: Song;
  favorites: Favorites;
  number?: number;
  detail?: string;
  here?: ('artist' | 'album')[];
  preferred?: boolean;
  onPlay: () => void;
}) {
  const nav = useNav();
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
        onPress={p.onPlay}>
        {(focused) => (
          <>
            <View style={styles.number}>
              {playing ? <Bars /> : <Text style={styles.numberText}>{p.number ?? ''}</Text>}
            </View>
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
                <Text numberOfLines={1} style={[styles.caption, focused && styles.rowFocusedText]}>
                  {p.detail}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.time, focused && styles.rowFocusedText]}>
              {duration(song.durationMs)}
            </Text>
          </>
        )}
      </Focusable>
      <Focusable
        label={starred ? 'Starred' : 'Star'}
        hint={starred ? 'Takes the star off' : 'Puts a star on it'}
        style={styles.small}
        focusedStyle={styles.smallFocused}
        onPress={() => p.favorites.toggle(song.id)}>
        {(focused) => (
          <Text style={[styles.smallText, starred && styles.on, focused && styles.rowFocusedText]}>
            {starred ? '★' : '☆'}
          </Text>
        )}
      </Focusable>
      {goes.length ? (
        <Focusable
          label="More"
          hint="Shows where else to go"
          style={styles.small}
          focusedStyle={styles.smallFocused}
          onPress={() => setMore(!more)}>
          {(focused) => <Text style={[styles.smallText, focused && styles.rowFocusedText]}>⋯</Text>}
        </Focusable>
      ) : null}
      {more
        ? goes.map((x) => (
            <Focusable
              key={x}
              label={`Go to ${x}`}
              hint={`Opens the ${x}`}
              style={styles.small}
              focusedStyle={styles.smallFocused}
              onPress={() =>
                nav.push({
                  name: x,
                  params: {id: x === 'artist' ? song.artistId : song.albumId},
                })
              }>
              {(focused) => (
                <Text
                  style={[styles.goText, focused && styles.rowFocusedText]}>{`Go to ${x}`}</Text>
              )}
            </Focusable>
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
          onPress={() => nav.push({name: 'now-playing'})}>
          {() => (
            <>
              <Art path={song.posterUrl} size={52} />
              <View style={styles.chipText}>
                <Text numberOfLines={1} style={styles.chipTitle}>
                  {song.title}
                </Text>
                <Text numberOfLines={1} style={styles.caption}>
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
  glyph: {color: colors.secondary, fontSize: 64},
  fill: {position: 'absolute', left: 0, top: 0, width: '100%', height: '100%'},
  tile: {width: 220, marginRight: 28, marginBottom: 36},
  tileFocused: {},
  frame: {borderWidth: 4, borderColor: 'transparent', borderRadius: 14, width: 228, height: 228},
  round: {borderRadius: 114},
  frameFocused: {borderColor: colors.focus},
  tileTitle: {color: colors.secondary, fontSize: type.small, fontWeight: '600', marginTop: 10},
  center: {textAlign: 'center'},
  textFocused: {color: colors.text},
  caption: {color: colors.secondary, fontSize: type.small},
  bars: {flexDirection: 'row', alignItems: 'flex-end', height: 24},
  bar: {width: 5, marginRight: 3, backgroundColor: colors.accent, borderRadius: 2},
  row: {flexDirection: 'row', alignItems: 'center', marginBottom: 8},
  line: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 14,
  },
  lineFocused: {backgroundColor: colors.focus},
  number: {width: 56, alignItems: 'flex-end', marginRight: 24},
  numberText: {color: colors.secondary, fontSize: type.body},
  titles: {flex: 1},
  songTitle: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  playing: {color: colors.accent},
  rowFocusedText: {color: colors.ground},
  time: {color: colors.secondary, fontSize: type.body, marginLeft: 20},
  small: {paddingHorizontal: 22, paddingVertical: 12, borderRadius: 14, marginLeft: 8},
  smallFocused: {backgroundColor: colors.focus},
  smallText: {color: colors.text, fontSize: type.body},
  goText: {color: colors.text, fontSize: type.small},
  on: {color: colors.accent},
  chipBox: {alignItems: 'flex-end'},
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.raised,
    borderRadius: 40,
    padding: 10,
    paddingRight: 24,
  },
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
