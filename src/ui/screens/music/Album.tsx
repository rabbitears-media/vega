// An album: the cover and its line, Play, Shuffle and the star, then its songs by disc and track.
import {join, plural, minutes} from '@rabbit-ears/core/format';
import React from 'react';
import {ScrollView, Text, View} from 'react-native';
import type {AlbumDetail} from '../../../app/music';
import {StarButton} from '../../controls';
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
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Art path={album.posterUrl} size={272} radius={24} label={album.title} />
          <View style={styles.about}>
            <Focusable
              label={album.artistName}
              hint="Opens the artist"
              style={styles.artist}
              focusedStyle={styles.artistFocused}
              onPress={() => nav.push({name: 'artist', params: {id: album.artistId}})}>
              {() => <Text style={styles.artistText}>{album.artistName}</Text>}
            </Focusable>
            <Text numberOfLines={2} style={styles.title}>
              {album.title}
            </Text>
            <Text style={styles.line}>
              {join(
                album.year,
                plural(album.songCount, 'song'),
                minutes(album.durationMs),
                album.lossless && 'Lossless',
              )}
            </Text>
          </View>
        </View>
        <View style={styles.buttons}>
          <Button
            title="Play"
            icon="lucide:play-filled"
            primary
            preferred
            disabled={!player}
            onPress={() => play()}
          />
          <Button
            iconOnly
            icon="lucide:shuffle"
            title="Shuffle"
            hint="Shuffles the album"
            disabled={!player}
            onPress={() => play(true)}
          />
          <StarButton
            label={starred ? 'Starred album' : 'Star album'}
            hint={starred ? 'Takes the star off' : 'Puts a star on it'}
            on={starred}
            onPress={() => favorites.toggle(album.id)}
          />
        </View>
        {album.overview ? (
          <Text numberOfLines={3} style={styles.overview}>
            {album.overview}
          </Text>
        ) : null}
        <View style={styles.songs}>
          {songs.map((song, index) => (
            <React.Fragment key={song.id}>
              {discs.length > 1 &&
              (index === 0 || song.discNumber !== songs[index - 1].discNumber) ? (
                <Text style={styles.disc}>{`Disc ${song.discNumber ?? 1}`}</Text>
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
        </View>
      </ScrollView>
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  chip: {position: 'absolute', top: 40, right: gutter, zIndex: 1},
  empty: {color: colors.secondary, fontSize: type.heading, marginTop: 120, textAlign: 'center'},
  content: {paddingHorizontal: gutter, paddingTop: 88, paddingBottom: 80},
  header: {flexDirection: 'row', alignItems: 'center'},
  about: {flex: 1, marginLeft: 32},
  artist: {alignSelf: 'flex-start'},
  artistFocused: {transform: [{scale: 1.04}]},
  artistText: {color: colors.accent, fontSize: 30, fontWeight: '500'},
  title: {color: colors.text, fontSize: 48, lineHeight: 60, fontWeight: '700', marginTop: 8},
  line: {color: colors.dim, fontSize: 30, marginTop: 8},
  buttons: {flexDirection: 'row', alignItems: 'center', marginTop: 32, paddingVertical: 12},
  overview: {color: colors.secondary, fontSize: 30, lineHeight: 42, marginTop: 20},
  songs: {marginTop: 20},
  disc: {color: colors.text, fontSize: 30, fontWeight: '600', marginTop: 24, marginBottom: 8},
});
