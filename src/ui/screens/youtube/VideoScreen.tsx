// A video: its header and actions, the videos either side of it and more from
// its channel.
import {PLAY_TOGETHER} from '@rabbit-ears/core/copy';
import {videoSub} from '@rabbit-ears/core/format';
import React, {useMemo} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import {Button, Focusable, FocusRow, HeaderFocus, useHeaderScroll} from '../../focus';
import {useSessionModel} from '../../model-context';
import {useNav} from '../../nav';
import type {Params} from '../../routes';
import {sheet} from '../../theme';
import {StarButton, WatchedButton} from '../../controls';
import {useLive, type Watch} from '../lists/use-live';
import {TogetherActions, useTogetherDetails} from '../account/together';
import {headerStyles as h, Message, useYouTube, VideoArt, VideoTile} from './parts';

export function VideoScreen({params}: {params: Params}) {
  const app = useSessionModel();
  const nav = useNav();
  const youtube = useYouTube(app);
  const together = useTogetherDetails(params.id);
  const scroll = useHeaderScroll();
  const {
    value: data,
    loaded,
    reload,
  } = useLive(
    app,
    async () => youtube?.video(params.id),
    ['library'],
    `${!!youtube}/${params.id}`,
    {
      // Asked only after this render, when shown is set.
      watch: (v): Watch => (v ? (id) => shown.has(id) : undefined),
    },
  );
  const star = useLive(
    app,
    async () => !!youtube && youtube.isFavorite(params.id),
    ['favorites'],
    `${!!youtube}/${params.id}`,
  );
  const shown = useMemo(
    () =>
      new Set(
        [data?.video, ...(data?.more ?? []), data?.previous, data?.next].flatMap((x) =>
          x ? [x.id] : [],
        ),
      ),
    [data],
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
  const {video, more, previous, next} = data;
  const favorite = star.value;
  const save = (p: Promise<unknown>) =>
    p.then(reload).catch((e) => app.fail('youtube.video', e, 'That did not save.'));
  /** In place of this page, so Back returns to where it was opened from. */
  const open = (id: string) => {
    nav.pop();
    nav.push({name: 'video', params: {id}});
  };
  return (
    <ScrollView ref={scroll.ref} style={h.page} contentContainerStyle={h.content}>
      <HeaderFocus.Provider value={scroll.toTop}>
        <View style={h.head}>
          <VideoArt video={video} style={styles.art} />
          <View style={h.headText}>
            <Text style={h.name} numberOfLines={2}>
              {video.title}
            </Text>
            <Text style={h.meta}>{videoSub(video, false)}</Text>
            <Focusable
              label={video.channelTitle}
              hint="Opens the channel"
              style={h.link}
              focusedStyle={styles.linkFocused}
              onPress={() => nav.push({name: 'channel', params: {id: video.channelId}})}>
              {() => <Text style={h.linkText}>{video.channelTitle}</Text>}
            </Focusable>
            <TogetherActions together={together}>
              <FocusRow style={h.actions}>
                <Button
                  title={
                    together?.current ? PLAY_TOGETHER : video.positionMs > 0 ? 'Resume' : 'Play'
                  }
                  icon="play-filled"
                  primary
                  preferred
                  hint="Plays the video"
                  onPress={() =>
                    together?.current
                      ? together.playTogether()
                      : nav.push({name: 'player', params: {id: video.id}})
                  }
                />
                <WatchedButton
                  step={video.watchStep ?? 0}
                  label={video.watched ? 'Mark as unwatched' : 'Mark as watched'}
                  onPress={() => save(youtube.setWatched(video, !video.watched))}
                />
                <StarButton
                  on={!!favorite}
                  label={favorite ? 'Unfavorite' : 'Favorite'}
                  hint={
                    favorite ? 'Takes the video out of favorites' : 'Adds the video to favorites'
                  }
                  onPress={() =>
                    youtube
                      .setFavorite(video.id, !favorite)
                      .catch((e) => app.fail('youtube.video', e, 'That did not save.'))
                  }
                />
                {together?.canOpen ? (
                  <Button title="Watch Together" icon="users" onPress={() => together.open()} />
                ) : null}
              </FocusRow>
            </TogetherActions>
            {video.overview ? (
              <Text style={h.overview} numberOfLines={4}>
                {video.overview}
              </Text>
            ) : null}
          </View>
        </View>
      </HeaderFocus.Provider>
      {next || previous ? (
        <FocusRow style={styles.neighbors}>
          {next ? <Button title={`Next: ${next.title}`} onPress={() => open(next.id)} /> : null}
          {previous ? (
            <Button title={`Previous: ${previous.title}`} onPress={() => open(previous.id)} />
          ) : null}
        </FocusRow>
      ) : null}
      {more.length ? (
        <FocusRow>
          <Text style={h.section}>{`More from ${video.channelTitle}`}</Text>
          <FlatList
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={3}
            updateCellsBatchingPeriod={50}
            removeClippedSubviews
            horizontal
            data={more}
            keyExtractor={(v) => v.id}
            renderItem={({item}) => <VideoTile video={item} showsChannel={false} />}
            showsHorizontalScrollIndicator={false}
          />
        </FocusRow>
      ) : null}
    </ScrollView>
  );
}

const styles = sheet({
  art: {width: 640, height: 360, borderRadius: 32},
  linkFocused: {transform: [{scale: 1.04}]},
  neighbors: {flexDirection: 'row', marginBottom: 40},
});
