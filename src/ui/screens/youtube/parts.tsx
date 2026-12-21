// What the YouTube screens share: the model for the active profile
// and the tiles and controls they draw.
import {videoSub} from '@rabbit-ears/core/format';
import {watchStatus} from '@rabbit-ears/core/watched';
import React, {useMemo, type ReactNode} from 'react';
import {Image, Text, View} from 'react-native';
import type {AppModel} from '../../../app/model';
import {YouTubeModel, type Channel, type Video} from '../../../app/youtube';
import {Focusable} from '../../focus';
import {WatchDot} from '../library/Tile';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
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

function Art(p: {
  uri?: string;
  label: string;
  round?: boolean;
  style: object;
  children?: ReactNode;
}) {
  const source = useModel().image(p.uri);
  return (
    <View style={[styles.art, p.round && styles.round, p.style]}>
      {source ? (
        <Image source={source} style={styles.image} aria-label={p.label} resizeMode="cover" />
      ) : null}
      {p.children}
    </View>
  );
}

function Progress({video, style}: {video: Video; style?: object}) {
  const done =
    video.positionMs > 0 && video.durationMs && !video.watched
      ? Math.min(1, video.positionMs / video.durationMs)
      : 0;
  return done ? (
    <View style={styles.track}>
      <View style={[styles.progress, style, {width: `${done * 100}%`}]} />
    </View>
  ) : null;
}

export function VideoArt(p: {video: Video; style: object}) {
  return (
    <Art uri={p.video.posterUrl} label={p.video.title} style={p.style}>
      <WatchDot status={watchStatus(p.video)} />
      <Progress video={p.video} />
    </Art>
  );
}

const videoLine = (v: Video, withChannel: boolean) => videoSub(v, withChannel);

export function VideoTile(p: {video: Video; showsChannel?: boolean; preferred?: boolean}) {
  const nav = useNav();
  const plays = usePlayKey();
  const {video} = p;
  return (
    <Focusable
      preferred={p.preferred}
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
            {videoLine(video, p.showsChannel ?? true)}
          </Text>
        </>
      )}
    </Focusable>
  );
}

export function ChannelTile(p: {channel: Channel; preferred?: boolean}) {
  const nav = useNav();
  const plays = usePlayKey();
  const {channel} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={channel.title}
      hint="Opens the channel"
      onPlayKey={plays.channel(channel.id)}
      focusedStyle={styles.lift}
      style={[styles.tile, styles.channelTile]}
      onPress={() => nav.push({name: 'channel', params: {id: channel.id}})}>
      {() => (
        <>
          <View style={styles.avatar}>
            <Art uri={channel.posterUrl} label={channel.title} round style={styles.avatarArt} />
            {channel.unwatchedCount > 0 ? <WatchDot status="unwatched" /> : null}
          </View>
          <Text numberOfLines={1} style={[styles.title, styles.centered]}>
            {channel.title}
          </Text>
          <Text numberOfLines={1} style={[styles.line, styles.centered]}>
            {`${channel.videoCount} ${channel.videoCount === 1 ? 'video' : 'videos'}`}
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
  art: {backgroundColor: colors.raised, overflow: 'hidden', borderRadius: 16},
  round: {borderRadius: 1000},
  image: {width: '100%', height: '100%'},
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 8,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  progress: {height: 8, backgroundColor: colors.accent},
  tile: {width: TILE, marginRight: GAP, marginBottom: 40},
  channelTile: {alignItems: 'center'},
  // A lift with no fill, as on Android TV; the grid leaves room for it.
  lift: {transform: [{scale: 1.1}]},
  thumb: {width: TILE, height: (TILE * 9) / 16},
  avatar: {width: 240, height: 240},
  avatarArt: {width: 240, height: 240},
  title: {color: colors.text, fontSize: 26, fontWeight: '500', lineHeight: 34, marginTop: 12},
  line: {color: colors.dim, fontSize: 24, lineHeight: 32},
  centered: {textAlign: 'center'},
});
