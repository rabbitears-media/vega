// What the YouTube screens share: the model for the active profile
// and the tiles and controls they draw.
import {plural, videoSub} from '@rabbit-ears/core/format';
import React, {useMemo, type ReactNode} from 'react';
import {Text, View, type ViewStyle} from 'react-native';
import type {AppModel} from '../../../app/model';
import {YouTubeModel, type Channel, type Video} from '../../../app/youtube';
import {Focusable} from '../../focus';
import {WatchDot} from '../library/Tile';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
import {Art, Bar} from '../detail/parts';
import {colors, gutter, type, sheet} from '../../theme';

export const COLUMNS = 4;

export function useYouTube(model: AppModel): YouTubeModel | undefined {
  const session = model.session;
  const profileId = model.profile?.id;
  return useMemo(
    () =>
      session && profileId
        ? new YouTubeModel({
            api: model.api,
            replica: session.replica,
            queue: session.queue,
            profileId,
          })
        : undefined,
    [model, session, profileId],
  );
}

export function Message(p: {children: ReactNode}) {
  return <Text style={styles.message}>{p.children}</Text>;
}

export function VideoArt(p: {video: Video; style: ViewStyle}) {
  const {video} = p;
  return (
    <Art path={video.posterUrl} label={video.title} style={p.style}>
      <WatchDot step={video.watchStep ?? 0} />
      <Bar
        value={video.positionMs > 0 && video.durationMs ? video.positionMs / video.durationMs : 0}
      />
    </Art>
  );
}

export function VideoTile(p: {video: Video; showsChannel?: boolean}) {
  const nav = useNav();
  const plays = usePlayKey();
  const {video} = p;
  return (
    <Focusable
      label={video.title}
      hint="Opens the video"
      onPlayKey={plays.video(video)}
      focusedStyle={styles.lift}
      style={styles.tile}
      onPress={() => nav.push({name: 'video', params: {id: video.id}})}>
      {() => (
        <>
          <VideoArt video={video} style={styles.thumb} />
          <Text numberOfLines={1} style={styles.title}>
            {video.title}
          </Text>
          <Text numberOfLines={1} style={styles.line}>
            {videoSub(video, p.showsChannel ?? true)}
          </Text>
        </>
      )}
    </Focusable>
  );
}

export function ChannelTile(p: {channel: Channel}) {
  const nav = useNav();
  const plays = usePlayKey();
  const {channel} = p;
  return (
    <Focusable
      label={channel.title}
      hint="Opens the channel"
      onPlayKey={plays.channel(channel.id)}
      focusedStyle={styles.lift}
      style={[styles.tile, styles.channelTile]}
      onPress={() => nav.push({name: 'channel', params: {id: channel.id}})}>
      {() => (
        <>
          <View style={styles.avatar}>
            <Art path={channel.posterUrl} label={channel.title} style={styles.avatarArt} />
            <WatchDot step={channel.watchStep ?? 0} />
          </View>
          <Text numberOfLines={1} style={[styles.title, styles.centered]}>
            {channel.title}
          </Text>
          <Text numberOfLines={1} style={[styles.line, styles.centered]}>
            {plural(channel.videoCount, 'video')}
          </Text>
        </>
      )}
    </Focusable>
  );
}

export const headerStyles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  content: {paddingHorizontal: gutter, paddingTop: 80, paddingBottom: 80},
  head: {flexDirection: 'row', marginBottom: 48},
  headText: {flex: 1, marginLeft: 48},
  name: {color: colors.text, fontSize: 48, fontWeight: '700', lineHeight: 60},
  meta: {color: colors.dim, fontSize: type.body, marginTop: 8},
  actions: {flexDirection: 'row', alignItems: 'center', marginTop: 28},
  span: {color: colors.secondary, fontSize: 26, maxWidth: 560, marginRight: 24},
  overview: {color: colors.secondary, fontSize: type.body, lineHeight: 40, marginTop: 24},
  section: {color: colors.text, fontSize: 34, fontWeight: '700', marginBottom: 20},
  link: {alignSelf: 'flex-start', marginTop: 8, paddingVertical: 4},
  linkText: {color: colors.accent, fontSize: type.body},
});

const TILE = 400;
const GAP = 40;

const styles = sheet({
  message: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  tile: {width: TILE, marginRight: GAP, marginBottom: 40},
  channelTile: {alignItems: 'center'},
  // A lift with no fill, as on Android TV; the grid leaves room for it.
  lift: {transform: [{scale: 1.1}]},
  thumb: {width: TILE, height: (TILE * 9) / 16, borderRadius: 16},
  avatar: {width: 240, height: 240},
  avatarArt: {width: 240, height: 240, borderRadius: 1000},
  title: {color: colors.text, fontSize: 26, fontWeight: '500', lineHeight: 34, marginTop: 12},
  line: {color: colors.dim, fontSize: 24, lineHeight: 32},
  centered: {textAlign: 'center'},
});
