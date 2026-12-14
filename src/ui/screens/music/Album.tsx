// An album: the cover and Play on the left, its songs by disc and track on the right.
import {join, plural, minutes} from '@rabbit-ears/core/format';
import React from 'react';
import {ScrollView, Text, View} from 'react-native';
import type {AlbumDetail} from '../../../app/music';
import {Button, Focusable} from '../../focus';
import {useNav} from '../../nav';
import type {Params} from '../../routes';
import {colors, gutter, type, sheet} from '../../theme';
import {useMusicPlayer} from './context';
import {useCatalog, useDetail, useFavorites} from './hooks';
import {Art, NowPlayingChip, TrackRow} from './parts';
import {useReady} from '../../ready';

export function Album({params}: {params: Params}) {
  const catalog = useCatalog();
  const player = useMusicPlayer();
  const nav = useNav();
  const favorites = useFavorites(catalog);
  const {value, loaded} = useDetail<AlbumDetail>(catalog, (c) => c.album(params.id), params.id);
  useReady(!!value && `album ${params.id}`);
  if (!value)
    return (
      <View style={styles.page}>
        <Text style={styles.empty}>{loaded ? 'Not available' : 'Loading…'}</Text>
      </View>
    );
  const {album, songs, discs} = value;
  const play = (shuffled = false) => player?.play(songs, {from: album.title, shuffled});
  const starred = favorites.has(album.id);
  return (
    <View style={styles.page}>
      <View style={styles.chip}>
        <NowPlayingChip />
      </View>
      <View style={styles.body}>
        <View style={styles.summary}>
          <Art path={album.posterUrl} size={440} label={album.title} />
          <Text numberOfLines={2} style={styles.title}>
            {album.title}
          </Text>
          <View style={styles.meta}>
            <Focusable
              label={album.artistName}
              hint="Opens the artist"
              style={styles.artist}
              focusedStyle={styles.artistFocused}
              onPress={() => nav.push({name: 'artist', params: {id: album.artistId}})}>
              {(focused) => (
                <Text style={[styles.artistText, focused && styles.artistTextFocused]}>
                  {album.artistName}
                </Text>
              )}
            </Focusable>
            <Text style={styles.line}>
              {join(
                album.year,
                plural(album.songCount, 'song'),
                minutes(album.durationMs),
                album.lossless && 'Lossless',
              )}
            </Text>
          </View>
          <View style={styles.buttons}>
            <Button title="Play" preferred disabled={!player} onPress={() => play()} />
            <Button title="Shuffle" disabled={!player} onPress={() => play(true)} />
            <Button
              title={starred ? '★ Starred' : '☆ Star'}
              onPress={() => favorites.toggle(album.id)}
            />
          </View>
          {album.overview ? (
            <Text numberOfLines={3} style={styles.overview}>
              {album.overview}
            </Text>
          ) : null}
        </View>
        <ScrollView style={styles.songs} contentContainerStyle={styles.songsContent}>
          {songs.map((song, index) => (
            <React.Fragment key={song.id}>
              {discs.length > 1 &&
              (index === 0 || song.discNumber !== songs[index - 1].discNumber) ? (
                <Text style={[styles.disc, index === 0 && styles.firstDisc]}>
                  {`Disc ${song.discNumber ?? 1}`}
                </Text>
              ) : null}
              <TrackRow
                song={song}
                favorites={favorites}
                number={song.trackNumber ?? index + 1}
                here={['album']}
                onPlay={() => player?.play(songs, {start: index, from: album.title})}
              />
            </React.Fragment>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 48},
  chip: {position: 'absolute', top: 40, right: gutter, zIndex: 1},
  empty: {color: colors.secondary, fontSize: type.heading, marginTop: 120, textAlign: 'center'},
  body: {flex: 1, flexDirection: 'row', paddingTop: 48},
  summary: {width: 640, marginRight: 80},
  title: {color: colors.text, fontSize: type.title, fontWeight: '700', marginTop: 28},
  meta: {flexDirection: 'row', alignItems: 'center', marginTop: 8},
  artist: {paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, marginRight: 16},
  artistFocused: {backgroundColor: colors.focus},
  artistText: {color: colors.accent, fontSize: type.body},
  artistTextFocused: {color: colors.ground},
  line: {color: colors.secondary, fontSize: type.body},
  buttons: {flexDirection: 'row', marginTop: 28},
  overview: {color: colors.secondary, fontSize: type.body, marginTop: 28},
  songs: {flex: 1},
  songsContent: {paddingVertical: 20, paddingBottom: 80},
  disc: {
    color: colors.secondary,
    fontSize: type.body,
    fontWeight: '700',
    paddingHorizontal: 22,
    marginTop: 24,
    marginBottom: 8,
  },
  firstDisc: {marginTop: 0},
});
