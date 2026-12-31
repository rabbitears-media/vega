// The video player: the picture with its subtitles, and over it, while the
// remote is in use, the title, seek bar and buttons. Left and right skip by
// the profile's amounts, pausing on a pending position Select plays from;
// Back closes what is open, then the player.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import type {HWEvent} from '@amazon-devices/react-native-kepler';
import {WATCH_TOGETHER} from '@rabbit-ears/core/copy';
import {SKIP_LABEL} from '@rabbit-ears/core/segments';
import React, {
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {Text, View} from 'react-native';
import {savePreferences} from '../../app/account';
import {takeHandoff} from '../../app/lists-stations';
import {syncLabelFor} from '../../app/together';
import {PlayerController, type Params} from '../../player/controller';
import {HOLD_MS, SCAN_MS, chapterAt, chapterLine, previewFrame, scanStep} from '../../player/scrub';
import {W3cOutput, vegaEnv} from '../../player/w3c';
import {useModel} from '../model-context';
import {useNav} from '../nav';
import {useBack} from './account/parts';
import {LeaveDialog, MemberNotice, SyncChip, WaitingCard, useTogether} from './account/together';
import {UpNextCard} from './detail/UpNextCard';
import {useMusicPlayer} from './music/context';
import {
  Card,
  ChapterStrip,
  ControlButton,
  Menu,
  QualityButton,
  Scrim,
  SeekBar,
  SkipControl,
  SkipGap,
  StationPause,
  Tag,
  qualityHeading,
  qualityRows,
  scanStage,
  styles,
  subtitleRows,
} from './player/parts';
import {VideoSurface} from './player/surface';
import {FocusRow, Refocus, Resume, Shown, useRemote, useStable} from '../focus';
import {useReady} from '../ready';

/** Controls fade this long after the last press while playing. */
const IDLE_MS = 3000;

type Popup = 'quality' | 'subtitles' | undefined;

export function PlayerScreen({params}: {params: Params}) {
  const model = useModel();
  const nav = useNav();
  const music = useMusicPlayer();
  const shared = useTogether(params.together ? params.id : undefined);
  const [{c, output}] = useState(() => {
    const out = new W3cOutput('video');
    return {
      output: out,
      c: new PlayerController({
        api: model.api,
        base: model.base!,
        profile: model.profile!,
        output: out,
        env: vegaEnv(model.base!),
        params,
        tuned: params.station ? takeHandoff(params.station) : undefined,
        shared,
        hold: (id) => model.session?.replica.hold(id),
        report: (context, e) => model.fail(context, e),
      }),
    };
  });
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [shown, setShown] = useState(true);
  const [popup, setPopup] = useState<Popup>();
  /** The button whose menu closed: it, not the seek bar, takes focus, until the bar has it or the controls fade. */
  const [opener, setOpener] = useState<Popup>();
  const [barAsked, askBar] = useReducer((n: number) => n + 1, 0);
  const [target, setTarget] = useState<number>();
  const [leaving, setLeaving] = useState<string>();
  const [strip, setStrip] = useState(false);
  const [scan, setScan] = useState<number>();
  const held = useRef<{key: string; timer: ReturnType<typeof setTimeout>}>(undefined);
  const [autoplay, setAutoplay] = useState(model.profile?.autoplay !== false);
  const onBar = useRef(true);
  /** The Skip control holds focus. */
  const onSkip = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const off = c.subscribe(redraw);
    c.open();
    return () => {
      off();
      c.close();
    };
  }, [c]);

  // A video takes the device's sound from the music, which waits paused.
  useEffect(() => {
    music?.pause();
  }, [music]);

  useEffect(() => {
    if (!c.done) return;
    if (c.notice) model.tell(c.notice);
    nav.pop();
  }, [c.done, c.notice, model, nav]);

  const poke = useCallback(() => {
    setShown(true);
    clearTimeout(idle.current);
    idle.current = setTimeout(() => setShown(false), IDLE_MS);
  }, []);
  // Counted from when the picture starts, not from while it loads.
  useEffect(() => {
    if (c.phase === 'playing') poke();
    return () => clearTimeout(idle.current);
  }, [poke, c.phase]);

  const close = useCallback(
    (scope: 'self' | 'everyone' = 'self') => {
      c.close(scope);
      nav.pop();
    },
    [c, nav],
  );

  // In the background playback stops and the player is released, as Amazon requires, leaving the
  // screen under it; a Watch Together goes on without this device.
  const visible = useContext(Shown);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!visible) closeRef.current('self');
  }, [visible]);

  const scrub = (by: number) => {
    if (c.live || c.phase !== 'playing') return;
    if (target === undefined && !output.paused()) c.togglePlay();
    const from = target ?? output.positionMs();
    const end = output.durationMs() ?? from;
    setTarget(Math.max(0, Math.min(end, from + by)));
  };

  const scrubRef = useRef(scrub);
  scrubRef.current = scrub;

  /** A press skips at once; held past HOLD_MS it scans, further the longer it is held, until released. */
  const press = (key: string, by: number) => {
    if (held.current?.key === key) return;
    release();
    scrub(by);
    const since = Date.now();
    const sign = Math.sign(by);
    const h = {
      key,
      timer: setTimeout(() => {
        h.timer = setInterval(() => {
          const step = scanStep(Date.now() - since);
          setScan(scanStage(step));
          scrubRef.current(sign * step);
        }, SCAN_MS);
      }, HOLD_MS),
    };
    held.current = h;
  };
  const release = () => {
    clearTimeout(held.current?.timer);
    clearInterval(held.current?.timer);
    held.current = undefined;
    setScan(undefined);
  };
  useEffect(() => release, []);

  const commit = () => {
    if (target === undefined) c.togglePlay();
    else c.seek(target);
    setTarget(undefined);
  };

  const openMenu = (menu: Popup) => {
    setOpener(undefined);
    setPopup(menu);
  };
  const closeMenu = () => {
    setOpener(popup);
    setPopup(undefined);
  };

  const playNext = useCallback(() => c.playNext(), [c]);
  const cancelUpNext = useCallback(() => c.cancelUpNext(), [c]);

  const back = () => {
    poke();
    release();
    if (leaving) setLeaving(undefined);
    else if (strip) setStrip(false);
    else if (c.upNext) {
      c.cancelUpNext();
    } else if (popup) closeMenu();
    else if (target !== undefined) {
      setTarget(undefined);
      c.togglePlay();
    } else if (c.phase === 'playing' && controls && !onBar.current) {
      setOpener(undefined);
      askBar();
    } else if (c.stillWatching) setLeaving(c.stillWatching);
    else close();
  };
  useBack(useStable(back));

  const profile = model.profile;
  // The chapters and menus belong to the title playing; Up next or the next title starts without them.
  if (c.phase !== 'playing' && (strip || popup || opener)) {
    setStrip(false);
    setPopup(undefined);
    setOpener(undefined);
  }
  const controls = shown || popup || strip || target !== undefined || output.paused();
  if (opener && !controls) setOpener(undefined);
  // A scrub, the chapter strip, a menu, Up next and the leave question have the screen.
  const segment =
    c.phase === 'playing' && target === undefined && !strip && !popup && !c.upNext && !leaving
      ? c.segment
      : undefined;
  const key = (e: HWEvent) => {
    if (e.eventKeyAction === 1) {
      if (held.current?.key === e.eventType) release();
      return;
    }
    // Over hidden controls Select skips, leaving them hidden.
    if (e.eventType === 'select' && onSkip.current && !controls) return;
    poke();
    if (strip && e.eventType === 'up') return setStrip(false);
    if (popup || leaving || c.upNext || c.error || strip) return;
    const behind = (profile?.skipBackSeconds ?? 10) * 1000;
    const ahead = (profile?.skipForwardSeconds ?? 10) * 1000;
    switch (e.eventType) {
      case 'playpause':
      case 'pause':
        return commit();
      case 'rewind':
      case 'skip_backward':
        return press(e.eventType, -behind);
      case 'forward':
      case 'skip_forward':
        return press(e.eventType, ahead);
      case 'left':
        return onBar.current ? press(e.eventType, -behind) : undefined;
      case 'right':
        return onBar.current ? press(e.eventType, ahead) : undefined;
      case 'down':
        if (onBar.current && c.chapters.length && target === undefined && !c.live) setStrip(true);
        return;
    }
  };
  useRemote(key);

  const stream = c.stream;
  useReady(
    c.phase === 'playing' && c.rolling && (output.paused() ? 'player paused' : 'player playing'),
  );
  const chapters = c.chapters;
  const frame = (ms: number) => {
    const f = previewFrame(stream?.previews, ms);
    return f && model.url(f);
  };
  // Made outside the strip's Playhead, so a tick that changes no chapter draws no card.
  const chapterFrame = (ms: number) => frame(ms + 1000);
  const playChapter = (ms: number) => {
    setStrip(false);
    c.seek(ms);
  };

  return (
    <View style={styles.screen}>
      <VideoSurface output={output} />
      <Playhead c={c} on={c.captioned}>
        {(ms) => {
          const cue = c.cue(ms);
          return cue ? (
            <Text style={[styles.cue, controls ? styles.cueHigh : styles.cueLow]} testID="cue">
              {cue}
            </Text>
          ) : null;
        }}
      </Playhead>
      {c.phase === 'starting' ? (
        <View style={styles.center}>
          <Text style={styles.sub}>Loading…</Text>
        </View>
      ) : null}
      {c.phase === 'off-air' ? (
        <View style={styles.center}>
          <Text style={styles.big}>{c.title}</Text>
          {c.offAir.map((l) => (
            <Text key={l} style={styles.sub}>
              {l}
            </Text>
          ))}
        </View>
      ) : null}
      {c.phase === 'playing' && stream ? (
        <View style={[styles.frame, !controls && styles.hidden]} pointerEvents="box-none">
          <Scrim strip={strip} />
          <View style={styles.stack}>
            {popup === 'quality' ? (
              <Menu
                heading={qualityHeading(stream)}
                rows={qualityRows(stream, c.pick, (p) => {
                  closeMenu();
                  c.selectQuality(p);
                })}
              />
            ) : null}
            {popup === 'subtitles' ? (
              <Menu
                rows={subtitleRows(c.subtitleTracks, c.subtitle, (s) => {
                  closeMenu();
                  c.selectSubtitles(s);
                })}
              />
            ) : null}
            {target === undefined ? (
              <View style={styles.head}>
                <View style={styles.titleBox}>
                  <View style={styles.titleRow}>
                    <Text style={styles.title} numberOfLines={1}>
                      {c.title}
                    </Text>
                    {c.together ? <SyncChip text={syncLabelFor(c.together, profile!.id)} /> : null}
                    {output.paused() ? <Tag text="Paused" /> : null}
                  </View>
                  {c.line && !strip ? (
                    <Text style={styles.line} numberOfLines={1}>
                      {c.line}
                    </Text>
                  ) : null}
                  {chapters.length && !strip ? (
                    <Playhead c={c} on={!!controls}>
                      {(ms) => (
                        <Text style={styles.line} numberOfLines={1}>
                          {chapterLine(chapters, ms)}
                        </Text>
                      )}
                    </Playhead>
                  ) : null}
                </View>
                {strip ? null : (
                  <FocusRow style={styles.buttons}>
                    {c.live ? <StationPause /> : null}
                    {c.live ? null : (
                      <QualityButton
                        stream={stream}
                        adjusting={c.adjusting}
                        preferred={opener === 'quality'}
                        onPress={() => openMenu('quality')}
                        onFocus={() => (onBar.current = false)}
                      />
                    )}
                    <ControlButton
                      title="Subtitles"
                      icon="captions"
                      preferred={opener === 'subtitles'}
                      onPress={() => openMenu('subtitles')}
                      onFocus={() => (onBar.current = false)}
                    />
                    {c.next && !c.together ? (
                      <ControlButton
                        title="Next"
                        icon="skip-forward-filled"
                        onPress={() => c.playNext()}
                        onFocus={() => (onBar.current = false)}
                      />
                    ) : null}
                  </FocusRow>
                )}
              </View>
            ) : null}
            {segment ? <SkipGap /> : null}
            <Playhead c={c} on={!!controls && !c.live}>
              {(ms) => (
                <Refocus.Provider value={barAsked}>
                  <Resume.Provider value={undefined}>
                    <SeekBar
                      positionMs={ms}
                      durationMs={c.durationMs}
                      targetMs={target}
                      scan={scan}
                      live={c.live}
                      preferred={!!controls && !popup && !strip && !opener}
                      marks={chapters.map((ch) => ch.startMs)}
                      preview={
                        target === undefined
                          ? undefined
                          : {
                              uri: frame(target),
                              chapter: chapters.length ? chapterLine(chapters, target) : undefined,
                            }
                      }
                      onFocus={() => {
                        onBar.current = true;
                        setOpener(undefined);
                      }}
                      onPress={commit}
                    />
                  </Resume.Provider>
                </Refocus.Provider>
              )}
            </Playhead>
            {strip ? (
              <Playhead c={c} on>
                {(ms) => (
                  <ChapterStrip
                    chapters={chapters}
                    playing={chapterAt(chapters, ms)}
                    frame={chapterFrame}
                    play={playChapter}
                  />
                )}
              </Playhead>
            ) : null}
          </View>
        </View>
      ) : null}
      {segment ? (
        <SkipControl
          title={SKIP_LABEL[segment.kind]}
          preferred={!controls}
          onPress={() => c.skipSegment()}
          onFocus={() => (onSkip.current = true)}
          onBlur={() => (onSkip.current = false)}
        />
      ) : null}
      {c.together?.hold ? <WaitingCard devices={c.together.hold.devices} /> : null}
      {shared?.pausedNotice ?? shared?.leftNotice ? (
        <MemberNotice text={(shared.pausedNotice ?? shared.leftNotice)!} />
      ) : null}
      {c.upNext ? (
        <View style={styles.corner} pointerEvents="box-none">
          <UpNextCard
            title={c.upNext.title}
            line={c.upNext.line}
            autoplay={autoplay}
            onAutoplay={(on) => {
              setAutoplay(on);
              savePreferences(model, model.profile!, {autoplay: on}).catch((e) =>
                model.fail('player.autoplay', e, 'Couldn’t save Autoplay.'),
              );
            }}
            play={playNext}
            cancel={cancelUpNext}
          />
        </View>
      ) : null}
      {c.phase === 'asking' ? (
        <Card
          title={c.asking!}
          buttons={[
            {title: 'Move here', onPress: () => c.answer('move')},
            {title: WATCH_TOGETHER, onPress: () => c.answer('together')},
            {title: 'Cancel', onPress: () => c.answer(undefined)},
          ]}
        />
      ) : null}
      {c.phase === 'failed' ? (
        <Card
          title={c.error ?? 'Playback failed.'}
          buttons={[{title: 'Back', onPress: () => close()}]}
        />
      ) : null}
      {leaving ? (
        <LeaveDialog
          text={leaving}
          keep={() => setLeaving(undefined)}
          leave={() => close('self')}
          endForAll={() => close('everyone')}
        />
      ) : null}
    </View>
  );
}

/** What shows the playhead, drawn again as it moves while `on`; still while it stands. */
function Playhead(p: {
  c: PlayerController;
  on: boolean;
  children: (positionMs: number) => ReactNode;
}) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const {c, on} = p;
  useEffect(() => (on ? c.onPlayhead(redraw) : undefined), [c, on]);
  return <>{p.children(c.positionMs)}</>;
}
