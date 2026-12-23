// An artist: the portrait and its line, Play, Shuffle and the star, Popular, and the albums.
import {join, plural} from '@rabbit-ears/core/format';
import React from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import type {ArtistDetail} from '../../../app/music';
import {StarButton} from '../../controls';
import {Button, FocusRow} from '../../focus';
import type {Params} from '../../routes';
import {colors, gutter, type, sheet} from '../../theme';
import {useMusicPlayer} from './context';
import {useCatalog, useDetail, useFavorites} from './hooks';
import {AlbumTile, Art, NowPlayingChip, TrackRow} from './parts';

export function Artist({params}: {params: Params}) {
  const catalog = useCatalog();
  const player = useMusicPlayer();
  const favorites = useFavorites(catalog);
  // Popular ranks the artist's songs by plays; a song's album, then the artist, hold it.
  const {value, loaded} = useDetail<ArtistDetail>(
    catalog,
    (c) => c.artist(params.id),
    params.id,
    (id) => id === params.id,
  );
  if (!value)
    return (
      <View style={styles.page}>
        <Text style={styles.empty}>{loaded ? 'Not available' : 'Loading…'}</Text>
      </View>
    );
  const {artist, popular, albums} = value;
  const play = async (shuffled: boolean) => {
    if (!player || !catalog) return;
    const songs = await catalog.songsByArtist(artist.id);
    await player.play(songs, {from: artist.name, shuffled});
  };
  const starred = favorites.has(artist.id);
  return (
    <View style={styles.page}>
      <View style={styles.chip}>
        <NowPlayingChip />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Art
            path={artist.posterUrl}
            size={224}
            round
            icon="lucide:mic-vocal"
            label={artist.name}
          />
          <View style={styles.about}>
            <Text numberOfLines={1} style={styles.name}>
              {artist.name}
            </Text>
            <Text style={styles.line}>
              {join(
                plural(artist.albumCount, 'album'),
                plural(artist.songCount, 'song'),
                artist.genres[0]?.name,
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
            onPress={() => play(false)}
          />
          <Button
            iconOnly
            icon="lucide:shuffle"
            title="Shuffle"
            hint="Shuffles the artist"
            disabled={!player}
            onPress={() => play(true)}
          />
          <StarButton
            label={starred ? 'Starred artist' : 'Star artist'}
            hint={starred ? 'Takes the star off' : 'Puts a star on it'}
            on={starred}
            onPress={() => favorites.toggle(artist.id)}
          />
        </View>
        {artist.overview ? (
          <Text numberOfLines={4} style={styles.overview}>
            {artist.overview}
          </Text>
        ) : null}
        {popular.length ? (
          <View style={styles.section}>
            <Text style={styles.heading}>Popular</Text>
            {popular.map((song, index) => (
              <TrackRow
                key={song.id}
                song={song}
                favorites={favorites}
                number={index + 1}
                here={['artist']}
                onPlay={() => player?.play(popular, {start: index, from: artist.name})}
              />
            ))}
          </View>
        ) : null}
        {albums.length ? (
          <FocusRow style={styles.section}>
            <Text style={styles.heading}>Albums</Text>
            <FlatList
              horizontal
              data={albums}
              keyExtractor={(a) => a.id}
              renderItem={({item}) => (
                <AlbumTile album={item} caption={item.year ? String(item.year) : ''} />
              )}
              showsHorizontalScrollIndicator={false}
              initialNumToRender={8}
              maxToRenderPerBatch={8}
              updateCellsBatchingPeriod={50}
              removeClippedSubviews
              windowSize={3}
              contentContainerStyle={styles.strip}
            />
          </FocusRow>
        ) : null}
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
  name: {color: colors.text, fontSize: 48, lineHeight: 60, fontWeight: '700'},
  line: {color: colors.dim, fontSize: 30, marginTop: 8},
  buttons: {flexDirection: 'row', alignItems: 'center', marginTop: 32, paddingVertical: 12},
  overview: {color: colors.secondary, fontSize: 30, lineHeight: 42, marginTop: 20},
  section: {marginTop: 32},
  heading: {color: colors.text, fontSize: 30, fontWeight: '600', marginBottom: 12},
  strip: {paddingVertical: 16, paddingLeft: 16},
});
