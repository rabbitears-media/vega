// What the YouTube screens share: the model for the active profile, loads
// that follow the replica, and the tiles and controls they draw.
import {videoSub} from '@rabbit-ears/core/format';
import React, {useCallback, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Image, Text, View} from 'react-native';
import type {AppModel} from '../../../app/model';
import {YouTubeModel, type Channel, type Video} from '../../../app/youtube';
import {Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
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

/**
 * What load answers, drawn again when the replica changes what it reads. A
 * burst of commits loads once. `loaded` stays false until the first answer;
 * a load that fails is reported and leaves what was drawn.
 */
export function useLive<T>(
  model: AppModel,
  load: () => Promise<T>,
  deps: unknown[],
): {data: T | undefined; loaded: boolean; reload: () => void} {
  const [state, setState] = useState<{data: T | undefined; loaded: boolean}>({
    data: undefined,
    loaded: false,
  });
  const latest = useRef(load);
  latest.current = load;
  const run = useCallback(() => {
    let current = true;
    latest
      .current()
      .then((data) => current && setState({data, loaded: true}))
      .catch((e) => {
        model.fail('youtube.load', e);
        if (current) setState((s) => ({...s, loaded: true}));
      });
    return () => {
      current = false;
    };
  }, [model]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => run(), [run, ...deps]);
  const replica = model.session?.replica;
  useEffect(() => {
    if (!replica) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = replica.subscribe((group) => {
      if (group !== 'library' && group !== 'watched' && group !== 'favorites') return;
      clearTimeout(timer);
      timer = setTimeout(run, 300);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [replica, run]);
  return {...state, reload: run};
}

export function Message(p: {children: ReactNode}) {
  return <Text style={styles.message}>{p.children}</Text>;
}

/** A segmented choice, the active one marked. */
export function Chip(p: {
  title: string;
  active?: boolean;
  preferred?: boolean;
  onPress: () => void;
}) {
  return (
    <Focusable
      label={p.title}
      hint={`Shows ${p.title}`}
      preferred={p.preferred}
      onPress={p.onPress}
      style={[styles.chip, p.active && styles.chipActive]}
      focusedStyle={styles.chipFocused}>
      {(focused) => (
        <Text
          style={[
            styles.chipText,
            (p.active || focused) && styles.chipTextOn,
            focused && styles.chipTextFocused,
          ]}>
          {p.title}
        </Text>
      )}
    </Focusable>
  );
}

function Art(p: {
  uri?: string;
  label: string;
  round?: boolean;
  style: object;
  children?: ReactNode;
}) {
  const model = useModel();
  return (
    <View style={[styles.art, p.round && styles.round, p.style]}>
      {p.uri ? (
        <Image
          source={{uri: model.url(p.uri), headers: model.auth}}
          style={styles.image}
          aria-label={p.label}
          resizeMode="cover"
        />
      ) : null}
      {p.children}
    </View>
  );
}

const Dot = () => <View style={styles.dot} />;

export function Progress({video, style}: {video: Video; style?: object}) {
  const done =
    video.positionMs > 0 && video.durationMs && !video.watched
      ? Math.min(1, video.positionMs / video.durationMs)
      : 0;
  return done ? <View style={[styles.progress, style, {width: `${done * 100}%`}]} /> : null;
}

export function VideoArt(p: {video: Video; style: object}) {
  return (
    <Art uri={p.video.posterUrl} label={p.video.title} style={p.style}>
      {p.video.watched ? null : <Dot />}
      <Progress video={p.video} />
    </Art>
  );
}

export const videoLine = (v: Video, withChannel: boolean) => videoSub(v, withChannel);

export function VideoTile(p: {video: Video; showsChannel?: boolean; preferred?: boolean}) {
  const nav = useNav();
  const {video} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={video.title}
      hint="Opens the video"
      focusedStyle={styles.tileFocused}
      style={styles.tile}
      onPress={() => nav.push({name: 'video', params: {id: video.id}})}>
      {(focused) => (
        <>
          <View style={[styles.frame, focused && styles.frameFocused]}>
            <VideoArt video={video} style={styles.thumb} />
          </View>
          <Text numberOfLines={1} style={[styles.title, focused && styles.titleFocused]}>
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
  const {channel} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={channel.title}
      hint="Opens the channel"
      focusedStyle={styles.tileFocused}
      style={[styles.tile, styles.channelTile]}
      onPress={() => nav.push({name: 'channel', params: {id: channel.id}})}>
      {(focused) => (
        <>
          <View style={[styles.avatarFrame, focused && styles.frameFocused]}>
            <Art uri={channel.posterUrl} label={channel.title} round style={styles.avatar}>
              {channel.unwatchedCount > 0 ? <Dot /> : null}
            </Art>
          </View>
          <Text numberOfLines={1} style={[styles.title, focused && styles.titleFocused]}>
            {channel.title}
          </Text>
          <Text numberOfLines={1} style={styles.line}>
            {`${channel.videoCount} ${channel.videoCount === 1 ? 'video' : 'videos'}`}
          </Text>
        </>
      )}
    </Focusable>
  );
}

export const headerStyles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  content: {paddingHorizontal: gutter, paddingTop: 60, paddingBottom: 80},
  head: {flexDirection: 'row', marginBottom: 48},
  headText: {flex: 1, marginLeft: 48},
  name: {color: colors.text, fontSize: 64, fontWeight: '700'},
  meta: {color: colors.secondary, fontSize: type.body, marginTop: 8},
  actions: {flexDirection: 'row', marginTop: 28},
  overview: {color: colors.secondary, fontSize: type.body, marginTop: 24},
  section: {color: colors.text, fontSize: type.heading, fontWeight: '600', marginBottom: 20},
  link: {alignSelf: 'flex-start', marginTop: 4, paddingVertical: 4},
  linkText: {color: colors.accent, fontSize: type.body},
});

const TILE = 400;
export const GAP = 32;

const styles = sheet({
  message: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  chip: {paddingHorizontal: 32, paddingVertical: 12, borderRadius: 12, marginRight: 16},
  chipActive: {backgroundColor: colors.raised},
  chipFocused: {backgroundColor: colors.focus},
  chipText: {color: colors.secondary, fontSize: type.body, fontWeight: '600'},
  chipTextOn: {color: colors.text},
  chipTextFocused: {color: colors.ground},
  art: {backgroundColor: colors.raised, overflow: 'hidden'},
  round: {borderRadius: 1000},
  image: {width: '100%', height: '100%'},
  dot: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.accent,
  },
  progress: {position: 'absolute', left: 0, bottom: 0, height: 8, backgroundColor: colors.accent},
  tile: {width: TILE, marginRight: GAP, marginBottom: 40},
  channelTile: {alignItems: 'center'},
  tileFocused: {},
  frame: {borderRadius: 12, borderWidth: 4, borderColor: 'transparent', overflow: 'hidden'},
  frameFocused: {borderColor: colors.focus},
  thumb: {width: TILE - 8, height: ((TILE - 8) * 9) / 16},
  avatarFrame: {borderRadius: 1000, borderWidth: 4, borderColor: 'transparent', padding: 4},
  avatar: {width: 220, height: 220},
  title: {color: colors.secondary, fontSize: type.body, fontWeight: '600', marginTop: 12},
  titleFocused: {color: colors.text},
  line: {color: colors.secondary, fontSize: type.small, marginTop: 2},
});
