// A channel: its header and actions over every video of it the profile may see.
import React, {useMemo} from 'react';
import {FlatList, Image, Text, View} from 'react-native';
import {join, plural, since} from '@rabbit-ears/core/format';
import {permute} from '@rabbit-ears/core/shuffle';
import {channelTarget, resumeOrStart} from '../../../app/play-key';
import {playRoute} from '../../../app/watch';
import type {Audience} from '../../../app/youtube';
import {Button, FocusRow} from '../../focus';
import {useSessionModel} from '../../model-context';
import {useNav} from '../../nav';
import type {Params} from '../../routes';
import {colors, sheet} from '../../theme';
import {StarButton, WatchedButton} from '../../controls';
import {useLive, type Watch} from '../lists/use-live';
import {COLUMNS, headerStyles as h, Message, useYouTube, VideoTile} from './parts';

const AUDIENCES: Audience[] = ['adults', 'everyone', 'kids'];
const AUDIENCE_NAME: Record<Audience, string> = {
  adults: 'Adults',
  everyone: 'Everyone',
  kids: 'Kids',
};

export function ChannelScreen({params}: {params: Params}) {
  const app = useSessionModel();
  const nav = useNav();
  const youtube = useYouTube(app);
  const {value: data, loaded} = useLive(
    app,
    async () => youtube?.channel(params.id),
    ['library'],
    `${!!youtube}/${params.id}`,
    {
      // Asked only after this render, when shown is set.
      watch: (v): Watch => (v ? (id) => shown.has(id) : undefined),
      patch: async (_replica, _profileId, v, ids) =>
        v && youtube ? {...v, ...(await youtube.patchChannel(v, ids))} : v,
    },
  );
  const star = useLive(
    app,
    async () => !!youtube && youtube.isFavorite(params.id),
    ['favorites'],
    `${!!youtube}/${params.id}`,
  );
  const shown = useMemo(
    () => new Set([params.id, ...(data?.videos.map((x) => x.id) ?? [])]),
    [params.id, data?.videos],
  );
  if (!loaded || !star.loaded)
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
  const {channel, videos} = data;
  const favorite = star.value;
  const target = channelTarget(videos);
  const allWatched = channel.unwatchedCount === 0;
  const adult = app.profile?.kind === 'adult';
  const act = (p: Promise<unknown>) =>
    p
      .then(() => app.session?.catchUp())
      .catch((e) => app.fail('youtube.channel', e, 'That did not save.'));
  const avatar = app.image(channel.posterUrl);
  const header = (
    <View>
      <View style={styles.identity}>
        <View style={styles.avatar}>
          {avatar ? (
            <Image source={avatar} style={styles.avatarImage} aria-label={channel.title} />
          ) : null}
        </View>
        <View style={styles.identityText}>
          <Text style={h.name} numberOfLines={1}>
            {channel.title}
          </Text>
          <Text style={h.meta}>
            {join(
              plural(channel.videoCount, 'video'),
              `${channel.unwatchedCount} unwatched`,
              channel.lastVideoOn && `Last video ${since(channel.lastVideoOn)}`,
            )}
          </Text>
        </View>
      </View>
      <FocusRow style={h.actions}>
        {target ? (
          <Button
            title={target.resume ? 'Resume' : 'Play'}
            icon="play-filled"
            primary
            preferred
            hint={target.resume ? 'Resumes the video in progress' : 'Plays the newest video'}
            onPress={() => nav.push(playRoute(resumeOrStart(target.video.id, target.resume)))}
          />
        ) : null}
        {target ? (
          <Text numberOfLines={1} style={h.span}>
            {target.video.title}
          </Text>
        ) : null}
        {videos.some((v) => !v.unavailable) ? (
          <Button
            iconOnly
            icon="shuffle"
            title="Shuffle"
            onPress={() => {
              const run = permute(videos.filter((v) => !v.unavailable));
              nav.push(playRoute({id: run[0].id, positionMs: 0, run: run.map((v) => v.id)}));
            }}
          />
        ) : null}
        <WatchedButton
          step={channel.watchStep ?? 0}
          label={allWatched ? 'Mark as unwatched' : 'Mark as watched'}
          onPress={() => act(youtube.setChannelWatched(channel.id, !allWatched))}
        />
        <StarButton
          on={!!favorite}
          label={favorite ? 'Unfavorite' : 'Favorite'}
          hint={favorite ? 'Takes the channel out of favorites' : 'Adds the channel to favorites'}
          onPress={() => act(youtube.setFavorite(channel.id, !favorite))}
        />
        {adult ? (
          <Button
            title={`For: ${AUDIENCE_NAME[channel.shownAudience]}`}
            icon="users"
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
      <Text style={[h.section, styles.videos]}>Videos</Text>
    </View>
  );
  return (
    <View style={h.page}>
      <FlatList
        // Rows, not tiles, with numColumns.
        initialNumToRender={3}
        maxToRenderPerBatch={2}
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
  identity: {flexDirection: 'row', alignItems: 'center'},
  identityText: {flex: 1, marginLeft: 40},
  avatar: {
    width: 224,
    height: 224,
    borderRadius: 1000,
    backgroundColor: colors.raised,
    overflow: 'hidden',
  },
  avatarImage: {width: '100%', height: '100%'},
  videos: {marginTop: 40},
});
