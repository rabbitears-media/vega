// A channel: its header and actions over every video of it the profile may see.
import React from 'react';
import {FlatList, Image, Text, View} from 'react-native';
import {join, plural, since} from '@rabbit-ears/core/format';
import type {Audience} from '../../../app/youtube';
import {Button, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import type {Params} from '../../routes';
import {colors, sheet} from '../../theme';
import {useLive} from '../lists/use-live';
import {COLUMNS, headerStyles as h, Message, useYouTube, VideoTile} from './parts';

const AUDIENCES: Audience[] = ['adults', 'everyone', 'kids'];
const AUDIENCE_NAME: Record<Audience, string> = {
  adults: 'Adults',
  everyone: 'Everyone',
  kids: 'Kids',
};

export function ChannelScreen({params}: {params: Params}) {
  const app = useModel();
  const nav = useNav();
  const youtube = useYouTube(app);
  const {value: data, loaded} = useLive(
    app,
    async () => {
      const detail = await youtube?.channel(params.id);
      return detail && {...detail, favorite: await youtube!.isFavorite(params.id)};
    },
    ['library', 'favorites'],
    `${!!youtube}/${params.id}`,
    {
      watch: (v) => {
        const shown = new Set([params.id, ...(v?.videos.map((x) => x.id) ?? [])]);
        return v ? (id) => shown.has(id) : undefined;
      },
      patch: async (_replica, _profileId, v, ids) =>
        v && youtube ? {...v, ...(await youtube.patchChannel(v, ids))} : v,
    },
  );
  if (!loaded)
    return (
      <View style={h.page}>
        <Message>Loading…</Message>
      </View>
    );
  if (!data || !youtube)
    return (
      <View style={h.page}>
        <Message>Not available</Message>
      </View>
    );
  const {channel, videos, favorite} = data;
  const newest = videos[0];
  const allWatched = channel.unwatchedCount === 0;
  const adult = app.profile?.kind === 'adult';
  const act = (p: Promise<unknown>) =>
    p
      .then(() => app.session?.catchUp())
      .catch((e) => app.fail('youtube.channel', e, 'That did not save.'));
  const avatar = app.image(channel.posterUrl);
  const header = (
    <View style={h.head}>
      <View style={styles.avatar}>
        {avatar ? (
          <Image source={avatar} style={styles.avatarImage} aria-label={channel.title} />
        ) : null}
      </View>
      <View style={h.headText}>
        <Text style={h.name} numberOfLines={1}>
          {channel.title}
        </Text>
        <Text style={h.meta}>
          {join(
            `${channel.videoCount} ${plural(channel.videoCount, 'video')}`,
            `${channel.unwatchedCount} unwatched`,
            channel.lastVideoOn && `Last video ${since(channel.lastVideoOn)}`,
          )}
        </Text>
        <FocusRow style={h.actions}>
          {newest ? (
            <Button
              title="Play"
              preferred
              hint="Plays the newest video"
              onPress={() => nav.push({name: 'player', params: {id: newest.id}})}
            />
          ) : null}
          <Button
            title={allWatched ? 'Mark as unwatched' : 'Mark as watched'}
            hint="Marks every video of the channel"
            onPress={() => act(youtube.setChannelWatched(channel.id, !allWatched))}
          />
          <Button
            title={favorite ? 'Unfavorite' : 'Favorite'}
            onPress={() => act(youtube.setFavorite(channel.id, !favorite))}
          />
          {adult ? (
            <Button
              title={`For: ${AUDIENCE_NAME[channel.shownAudience]}`}
              hint="Changes whom the channel is for"
              onPress={() =>
                act(
                  youtube.setAudience(
                    channel.id,
                    AUDIENCES[(AUDIENCES.indexOf(channel.shownAudience) + 1) % AUDIENCES.length],
                  ),
                )
              }
            />
          ) : null}
        </FocusRow>
        {channel.overview ? (
          <Text style={h.overview} numberOfLines={3}>
            {channel.overview}
          </Text>
        ) : null}
      </View>
    </View>
  );
  return (
    <View style={h.page}>
      <FlatList
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={3}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews
        data={videos}
        numColumns={COLUMNS}
        keyExtractor={(v) => v.id}
        ListHeaderComponent={header}
        renderItem={({item}) => <VideoTile video={item} showsChannel={false} />}
        contentContainerStyle={h.content}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

const styles = sheet({
  avatar: {
    width: 240,
    height: 240,
    borderRadius: 1000,
    backgroundColor: colors.raised,
    overflow: 'hidden',
  },
  avatarImage: {width: '100%', height: '100%'},
});
