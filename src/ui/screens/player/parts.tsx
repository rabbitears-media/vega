// The player's overlays: the scrim, the seek bar and its buttons, the track and
// quality menus, and the cards that take the screen (errors, asking).
// Sizes are the Android TV player's, doubled to 1920×1080.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {Defs, LinearGradient, Rect, Stop, Svg} from '@amazon-devices/react-native-svg';
import {clock, language} from '@rabbit-ears/core/format';
import {pillText, qualityMenu, type Pick, type Stream} from '@rabbit-ears/core/quality';
import type {Schemas} from '@rabbit-ears/core';
import React, {memo, useState, type ReactNode} from 'react';
import {Dimensions, Image, ScrollView, StyleSheet, Text, View} from 'react-native';
import type {SubtitleChoice} from '../../../player/controller';
import {chapterLabel, type Chapter} from '../../../player/scrub';
import {Focusable, FocusRow} from '../../focus';
import {Icon, type IconName} from '../../icon';
import {colors, gutter, sheet} from '../../theme';

/** The tag fill of a badge, a chip or the Paused tag. */
const TAG = 'rgba(255,255,255,0.16)';
/** Dark ink at a focused control, light at rest, `alpha` of the way opaque. */
const ink = (focused: boolean, alpha: number) =>
  focused ? `rgba(28,28,30,${alpha})` : `rgba(242,242,247,${alpha})`;

/** What the scan steps of `scanStep` are, from the slowest: the dots lit and the speed shown. */
const SCAN_STEPS = [10_000, 30_000, 60_000, 150_000];
const SCAN_SPEEDS = ['40 s a second', '2 min a second', '4 min a second', '10 min a second'];

/** The scan stage, 1 to 4, of a step `scanStep` returns. */
export const scanStage = (stepMs: number) => SCAN_STEPS.indexOf(Math.abs(stepMs)) + 1;

/** Darkens the bottom of the picture where the controls sit, as far as the chapter strip needs. */
export function Scrim(p: {strip: boolean}) {
  const stops = p.strip
    ? [
        [0.15, 0],
        [0.65, 0.9],
      ]
    : [
        [0.45, 0],
        [1, 0.85],
      ];
  const screen = Dimensions.get('window');
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* Vega's SVG mis-sizes percentages; the whole screen is the window. */}
      <Svg width={screen.width} height={screen.height}>
        <Defs>
          <LinearGradient id="player-scrim" x1="0" y1="0" x2="0" y2="1">
            {stops.map(([at, opacity]) => (
              <Stop key={at} offset={at} stopColor="#000" stopOpacity={opacity} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width={screen.width} height={screen.height} fill="url(#player-scrim)" />
      </Svg>
    </View>
  );
}

/** A small label beside the title, as Paused. */
export function Tag({text}: {text: string}) {
  return (
    <View style={styles.tag}>
      <Text style={styles.tagText}>{text}</Text>
    </View>
  );
}

const total = (seconds: number) => `${seconds < 0 ? '-' : '+'}${clock(Math.abs(seconds))}`;

function Badge(p: {text: string; amber?: boolean; stage?: number}) {
  return (
    <View style={[styles.badge, p.amber && styles.badgeAmber]}>
      <Text style={[styles.badgeText, p.amber && styles.dark]}>{p.text}</Text>
      {p.stage ? (
        <View style={styles.dots}>
          {[1, 2, 3, 4].map((n) => (
            <View key={n} style={[styles.dot, n > p.stage! && styles.dotOff]} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function SeekBar(p: {
  positionMs: number;
  durationMs?: number;
  /** The pending position while scrubbing. */
  targetMs?: number;
  /** The scan stage, 1 to 4, while a held key scans. */
  scan?: number;
  live: boolean;
  /** Takes focus as it turns true: Vega drops focus from faded controls. */
  preferred: boolean;
  /** Where chapters start, marked on the track. */
  marks?: number[];
  /** Over the pending position while scrubbing: its frame, absolute, and its chapter. */
  preview?: {uri?: string; chapter?: string};
  onFocus: () => void;
  onPress: () => void;
}) {
  const [width, setWidth] = useState(0);
  const length = p.durationMs ?? 0;
  const shown = p.targetMs !== undefined ? p.targetMs : p.positionMs;
  const at = (ms: number) => (p.live ? 1 : length ? Math.min(1, ms / length) : 0);
  const fraction = at(shown);
  const scrubbing = p.targetMs !== undefined && length > 0;
  const preview = scrubbing ? p.preview : undefined;
  const px = Dimensions.get('window').width / 1920;
  const card = 400 * px;
  const left = Math.min(Math.max(0, width - card), Math.max(0, fraction * width - card / 2));
  const moved = Math.round((shown - p.positionMs) / 1000);
  return (
    <>
      <View style={styles.trackBox} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {preview ? (
          <View style={[styles.scrubbing, {left}]}>
            <View style={styles.badges}>
              {p.scan ? <Badge amber text={SCAN_SPEEDS[p.scan - 1]} stage={p.scan} /> : null}
              <Badge text={total(moved)} />
            </View>
            <View testID="scrub-preview" style={styles.preview}>
              {preview.uri ? (
                <Image
                  source={{uri: preview.uri}}
                  aria-label="Preview"
                  style={styles.previewImage}
                  resizeMode="cover"
                />
              ) : null}
              <View style={styles.previewRow}>
                <Text style={styles.previewTime}>{clock(shown / 1000)}</Text>
                {preview.chapter ? (
                  <Text numberOfLines={1} style={styles.previewChapter}>
                    {preview.chapter}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>
        ) : null}
        <Focusable
          preferred={p.preferred}
          testID="seek-bar"
          label={p.live ? 'Live' : `${clock(shown / 1000)} of ${clock(length / 1000)}`}
          hint={p.live ? 'Live' : 'Plays or pauses; left and right skip'}
          onPress={p.onPress}
          onFocus={p.onFocus}
          style={styles.track}
          focusedStyle={styles.trackFocused}>
          {() => (
            <>
              <View style={styles.bar}>
                <View style={[styles.fill, {width: `${fraction * 100}%`}]} />
              </View>
              {length
                ? (p.marks ?? [])
                    .filter((ms) => ms > 0 && ms < length)
                    .map((ms) => (
                      <View key={ms} style={[styles.mark, {left: `${at(ms) * 100}%`}]} />
                    ))
                : null}
              {scrubbing ? (
                <View style={[styles.origin, {left: `${at(p.positionMs) * 100}%`}]} />
              ) : null}
              {p.live ? null : <View style={[styles.knob, {left: `${fraction * 100}%`}]} />}
            </>
          )}
        </Focusable>
      </View>
      <View style={styles.timeRow}>
        {p.live ? (
          <Text style={styles.live}>LIVE</Text>
        ) : (
          <>
            <Text style={styles.time}>{clock(shown / 1000)}</Text>
            <View style={styles.spacer} />
            {p.targetMs !== undefined ? (
              <>
                <Text style={styles.hint}>
                  {p.scan ? 'Release to stop' : 'Select to play from here · Back to return'}
                </Text>
                <View style={styles.spacer} />
              </>
            ) : null}
            <Text style={styles.time}>{`-${clock(Math.max(0, length - shown) / 1000)}`}</Text>
          </>
        )}
      </View>
    </>
  );
}

/** `1080p Direct play 8 Mb/s`, or `1080p Auto 3 Mb/s` while Auto picks the rung. */
const pillLabel = (s: Stream, adjusting: boolean) => {
  if (adjusting) return 'Adjusting…';
  const t = pillText(s);
  return [t.res, t.hdr, t.label, t.bitrate].filter(Boolean).join(' ');
};

interface Row {
  key: string;
  title: string;
  detail?: string;
  /** At the row's end, in `trailingColor`. */
  trailing?: string;
  trailingColor?: string;
  /** A divider follows the row. */
  rule?: boolean;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
}

/** A round button on the controls, lit while it holds focus, telling the screen it does. */
function Pill(p: {
  label: string;
  preferred?: boolean;
  onPress: () => void;
  onFocus: () => void;
  onBlur?: () => void;
  children: (focused: boolean) => ReactNode;
}) {
  return (
    <Focusable
      label={p.label}
      hint={p.label}
      preferred={p.preferred}
      onPress={p.onPress}
      onFocus={p.onFocus}
      onBlur={p.onBlur}
      style={styles.control}
      focusedStyle={styles.controlFocused}>
      {p.children}
    </Focusable>
  );
}

function PillText(p: {focused: boolean; children: ReactNode}) {
  return <Text style={[styles.controlText, p.focused && styles.dark]}>{p.children}</Text>;
}

/** A button on the controls: its words, and an icon before them. */
export function ControlButton(p: {
  title: string;
  icon?: IconName;
  /** Takes focus as it turns true. */
  preferred?: boolean;
  onPress: () => void;
  onFocus: () => void;
}) {
  return (
    <Pill label={p.title} preferred={p.preferred} onPress={p.onPress} onFocus={p.onFocus}>
      {(focused) => (
        <>
          {p.icon ? (
            <Icon name={p.icon} size={44} color={focused ? colors.ground : colors.text} />
          ) : null}
          <PillText focused={focused}>{p.title}</PillText>
        </>
      )}
    </Pill>
  );
}

/**
 * Skip Intro or Skip Credits, over the seek bar's right end, the controls shown or not; the
 * stack leaves SKIP_GAP for it under the buttons.
 */
export function SkipControl(p: {
  title: string;
  /** Takes focus as it turns true: while the controls are hidden. */
  preferred: boolean;
  onPress: () => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  return (
    <View style={styles.skipBox} pointerEvents="box-none">
      <Pill
        label={p.title}
        preferred={p.preferred}
        onPress={p.onPress}
        onFocus={p.onFocus}
        onBlur={p.onBlur}>
        {(focused) => <PillText focused={focused}>{p.title}</PillText>}
      </Pill>
    </View>
  );
}

/** The room the Skip control takes between the buttons and the seek bar. */
export const SkipGap = () => <View style={styles.skipGap} />;

/** A station can't pause: its pause shows, dimmed and out of the focus row. */
export function StationPause() {
  return (
    <View accessible aria-label="Pause" aria-disabled style={[styles.control, styles.inert]}>
      <Icon name="pause-filled" size={44} color={colors.text} />
    </View>
  );
}

/** The quality pill: its tags as chips, then the delivery and the bitrate dimmed. */
export function QualityButton(p: {
  stream: Stream;
  adjusting: boolean;
  /** Takes focus as it turns true. */
  preferred?: boolean;
  onPress: () => void;
  onFocus: () => void;
}) {
  const t = pillText(p.stream);
  return (
    <Pill
      label={pillLabel(p.stream, p.adjusting)}
      preferred={p.preferred}
      onPress={p.onPress}
      onFocus={p.onFocus}>
      {(focused) =>
        p.adjusting ? (
          <PillText focused={focused}>Adjusting…</PillText>
        ) : (
          <>
            {[t.res, t.hdr].filter(Boolean).map((tag) => (
              <View key={tag} style={[styles.chip, {backgroundColor: ink(focused, 0.18)}]}>
                <Text style={[styles.chipText, focused && styles.dark]}>{tag}</Text>
              </View>
            ))}
            <PillText focused={focused}>{t.label}</PillText>
            <Text style={[styles.rate, {color: ink(focused, 0.65)}]}>{t.bitrate}</Text>
          </>
        )
      }
    </Pill>
  );
}

/** A menu above the controls at the right, its checked row focused as it opens. */
export function Menu(p: {heading?: string; rows: Row[]}) {
  return (
    <View style={styles.menu}>
      {p.heading ? <Text style={styles.menuHeading}>{p.heading}</Text> : null}
      <ScrollView>
        {p.rows.map((r) => (
          <React.Fragment key={r.key}>
            <Focusable
              preferred={r.checked}
              disabled={r.disabled}
              label={r.title}
              hint={r.detail}
              onPress={r.onPress}
              style={[styles.row, r.disabled && styles.blocked]}
              focusedStyle={styles.rowFocused}>
              {(focused) => (
                <>
                  <View style={styles.check}>
                    {r.checked ? (
                      <Icon name="check" size={30} color={focused ? colors.ground : colors.text} />
                    ) : null}
                  </View>
                  <View style={styles.rowText}>
                    <Text style={[styles.rowTitle, focused && styles.dark]}>{r.title}</Text>
                    {r.detail ? (
                      <Text style={[styles.rowDetail, {color: ink(focused, 0.7)}]}>{r.detail}</Text>
                    ) : null}
                  </View>
                  {r.trailing ? (
                    <Text
                      style={[
                        styles.rowTrailing,
                        {color: focused ? colors.ground : r.trailingColor ?? colors.secondary},
                      ]}>
                      {r.trailing}
                    </Text>
                  ) : null}
                </>
              )}
            </Focusable>
            {r.rule ? <View style={styles.rule} /> : null}
          </React.Fragment>
        ))}
      </ScrollView>
    </View>
  );
}

/** Gray while blocked, green when it plays as it is, else the accent. */
export function qualityRows(s: Stream, pick: Pick, choose: (p: Pick) => void): Row[] {
  return qualityMenu(s, pick).entries.map((e) => ({
    key: String(e.pick),
    title: e.name,
    detail: e.detail,
    trailing: e.verdict,
    trailingColor: e.blocked ? colors.secondary : e.green ? colors.ok : colors.accent,
    rule: e.rule,
    checked: e.checked,
    disabled: e.blocked,
    onPress: () => choose(e.pick),
  }));
}

export const qualityHeading = (s: Stream) => (s.away ? 'Away from home' : 'On your home network');

export function subtitleRows(
  tracks: Schemas['Track'][],
  choice: SubtitleChoice,
  choose: (c: SubtitleChoice) => void,
): Row[] {
  return [
    {key: 'off', title: 'Off', checked: choice === 'off', onPress: () => choose('off')},
    {
      key: 'forced',
      title: 'Only for non-English',
      detail: 'Shows the forced track when another language is spoken',
      checked: choice === 'forced',
      onPress: () => choose('forced'),
    },
    ...tracks.map((t) => ({
      key: t.id,
      title: language(t.language) + (t.title ? ` ${t.title}` : ''),
      detail: /sdh/i.test(t.title ?? '') ? 'Includes sound cues' : undefined,
      checked: choice === t.id,
      onPress: () => choose(t.id),
    })),
  ];
}

/** One card a chapter, its picture the frame at its start; the one playing as it opens is focused first. */
export const ChapterStrip = memo(function ChapterStrip(p: {
  chapters: Chapter[];
  playing?: number;
  frame: (ms: number) => string | undefined;
  play: (ms: number) => void;
}) {
  const [first] = useState(p.playing ?? 0);
  return (
    <FocusRow style={styles.strip} testID="chapter-strip">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.stripContent}>
        {p.chapters.map((c, i) => {
          const uri = p.frame(c.startMs);
          return (
            <Focusable
              key={c.id}
              preferred={i === first}
              label={chapterLabel(p.chapters, i)}
              hint="Plays from here"
              onPress={() => p.play(c.startMs)}
              style={styles.chapter}
              focusedStyle={styles.chapterFocused}>
              {() => (
                <>
                  <View style={styles.chapterFrame}>
                    {uri ? (
                      <Image
                        source={{uri}}
                        aria-label={chapterLabel(p.chapters, i)}
                        style={styles.previewFrame}
                        resizeMode="cover"
                      />
                    ) : null}
                  </View>
                  <Text numberOfLines={1} style={styles.chapterLabel}>
                    {chapterLabel(p.chapters, i)}
                  </Text>
                  <Text style={[styles.chapterTime, i === p.playing && styles.chapterNow]}>
                    {clock(c.startMs / 1000) + (i === p.playing ? ' · Playing' : '')}
                  </Text>
                </>
              )}
            </Focusable>
          );
        })}
      </ScrollView>
    </FocusRow>
  );
});

/** A card centered over the picture, its first button focused. */
export function Card(p: {title: string; buttons: {title: string; onPress: () => void}[]}) {
  return (
    <View style={styles.scrim}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{p.title}</Text>
        <FocusRow style={styles.cardButtons}>
          {p.buttons.map((b, i) => (
            <Focusable
              key={b.title}
              preferred={i === 0}
              label={b.title}
              hint={b.title}
              onPress={b.onPress}
              style={styles.cardButton}
              focusedStyle={styles.cardButtonFocused}>
              {(focused) => (
                <Text style={[styles.cardButtonText, focused && styles.dark]}>{b.title}</Text>
              )}
            </Focusable>
          ))}
        </FocusRow>
      </View>
    </View>
  );
}

export const styles = sheet({
  screen: {flex: 1, backgroundColor: '#000'},
  frame: {position: 'absolute', left: 0, right: 0, top: 0, bottom: 0},
  stack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 80,
    paddingBottom: 60,
  },
  trackBox: {marginTop: 26, height: 44, justifyContent: 'center'},
  track: {height: 44, justifyContent: 'center'},
  trackFocused: {},
  bar: {
    height: 12,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  fill: {height: 12, backgroundColor: colors.accent},
  mark: {
    position: 'absolute',
    top: 15,
    width: 6,
    height: 14,
    marginLeft: -3,
    backgroundColor: '#0B0F14',
  },
  origin: {
    position: 'absolute',
    top: 8,
    width: 4,
    height: 28,
    marginLeft: -2,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  knob: {
    position: 'absolute',
    top: 0,
    width: 6,
    height: 44,
    marginLeft: -3,
    backgroundColor: '#fff',
  },
  scrubbing: {position: 'absolute', bottom: 44, width: 400},
  badges: {flexDirection: 'row', gap: 16, marginBottom: 20},
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    height: 56,
    paddingHorizontal: 20,
    borderRadius: 28,
    backgroundColor: TAG,
  },
  badgeAmber: {backgroundColor: colors.accent},
  badgeText: {color: colors.text, fontSize: 26, fontWeight: '700'},
  dots: {flexDirection: 'row', gap: 8},
  dot: {width: 16, height: 16, borderRadius: 8, backgroundColor: colors.ground},
  dotOff: {opacity: 0.3},
  preview: {backgroundColor: colors.raised, borderRadius: 12, overflow: 'hidden'},
  previewImage: {width: '100%', aspectRatio: 16 / 9},
  previewFrame: {width: '100%', height: '100%'},
  previewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 16,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  previewTime: {color: colors.text, fontSize: 24, fontWeight: '700'},
  previewChapter: {color: colors.secondary, fontSize: 24, flexShrink: 1},
  timeRow: {flexDirection: 'row', alignItems: 'center', marginTop: 24},
  spacer: {flex: 1},
  time: {color: colors.text, fontSize: 30},
  hint: {color: colors.secondary, fontSize: 30},
  live: {color: colors.error, fontSize: 30, fontWeight: '700'},
  head: {flexDirection: 'row', alignItems: 'flex-end'},
  titleBox: {flex: 1, gap: 6},
  title: {color: colors.text, fontSize: 52, fontWeight: '700', lineHeight: 64, flexShrink: 1},
  line: {color: colors.secondary, fontSize: 30, lineHeight: 42},
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: 20},
  tag: {backgroundColor: TAG, borderRadius: 6, paddingHorizontal: 10},
  tagText: {color: colors.text, fontSize: 24, fontWeight: '700', lineHeight: 32},
  buttons: {flexDirection: 'row', gap: 20, paddingLeft: 40},
  control: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    height: 64,
    paddingHorizontal: 24,
    borderRadius: 32,
    backgroundColor: colors.tonal,
  },
  controlFocused: {backgroundColor: colors.focus, transform: [{scale: 1.05}]},
  controlText: {color: colors.text, fontSize: 30, fontWeight: '700'},
  inert: {opacity: 0.4},
  chip: {borderRadius: 6, paddingHorizontal: 10},
  chipText: {color: colors.text, fontSize: 24, fontWeight: '700', lineHeight: 32},
  rate: {fontSize: 30, fontWeight: '400'},
  dark: {color: colors.ground},
  cueHigh: {bottom: 330},
  cueLow: {bottom: 90},
  hidden: {opacity: 0},
  // Above the stack's 60 of padding and the seek bar's 70, with 20 between.
  skipBox: {position: 'absolute', right: 80, bottom: 150},
  skipGap: {height: 84},
  cue: {
    position: 'absolute',
    left: gutter,
    right: gutter,
    textAlign: 'center',
    color: colors.text,
    fontSize: 44,
    textShadowColor: '#000',
    textShadowRadius: 6,
  },
  menu: {
    alignSelf: 'flex-end',
    width: 710,
    maxHeight: 640,
    marginBottom: 24,
    paddingVertical: 12,
    backgroundColor: colors.raised,
    borderRadius: 28,
  },
  menuHeading: {color: colors.secondary, fontSize: 26, paddingHorizontal: 36, paddingVertical: 12},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    marginHorizontal: 12,
    paddingHorizontal: 26,
    paddingVertical: 14,
    borderRadius: 18,
  },
  rowFocused: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  blocked: {opacity: 0.45},
  check: {width: 30, height: 30},
  rowText: {flex: 1},
  rowTitle: {color: colors.text, fontSize: 30, fontWeight: '700', lineHeight: 40},
  rowDetail: {fontSize: 26, lineHeight: 36},
  rowTrailing: {fontSize: 30, fontWeight: '700'},
  rule: {height: 2, marginHorizontal: 36, marginVertical: 6, backgroundColor: colors.tonal},
  strip: {marginTop: 24},
  stripContent: {paddingVertical: 30, paddingHorizontal: 20},
  chapter: {width: 320, marginRight: 40, gap: 10},
  chapterFocused: {transform: [{scale: 1.1}]},
  chapterFrame: {
    width: 320,
    height: 180,
    borderRadius: 12,
    backgroundColor: colors.raised,
    overflow: 'hidden',
  },
  chapterLabel: {color: colors.text, fontSize: 26, fontWeight: '700'},
  chapterTime: {color: colors.secondary, fontSize: 24},
  chapterNow: {color: colors.accent},
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  corner: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'flex-end',
    justifyContent: 'flex-end',
    paddingHorizontal: 80,
    paddingVertical: 60,
  },
  card: {width: 820, backgroundColor: colors.raised, borderRadius: 28, padding: 48},
  cardTitle: {
    color: colors.text,
    fontSize: 48,
    fontWeight: '700',
    lineHeight: 60,
    textAlign: 'center',
  },
  cardButtons: {gap: 20, marginTop: 36},
  cardButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 76,
    borderRadius: 12,
    backgroundColor: colors.tonal,
  },
  cardButtonFocused: {backgroundColor: colors.focus, transform: [{scale: 1.08}]},
  cardButtonText: {color: colors.text, fontSize: 30, fontWeight: '700'},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  big: {color: colors.text, fontSize: 76, fontWeight: '700', textAlign: 'center'},
  sub: {color: colors.secondary, fontSize: 36, marginTop: 20, textAlign: 'center'},
});
