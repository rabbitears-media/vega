// The player's overlays: the seek bar and its buttons, the track and quality
// menus, and the cards that take the screen (Up next, errors, leaving).
import '../../../player/intl';
import {clock, language} from '@rabbit-ears/core/format';
import {pillText, qualityMenu, type Pick, type Stream} from '@rabbit-ears/core/quality';
import type {Schemas} from '@rabbit-ears/core';
import React from 'react';
import {ScrollView, Text, View} from 'react-native';
import type {SubtitleChoice} from '../../../player/controller';
import {Button, Focusable} from '../../focus';
import {colors, gutter, type, sheet} from '../../theme';

export function SeekBar(p: {
  positionMs: number;
  durationMs?: number;
  /** The pending position while scrubbing. */
  targetMs?: number;
  live: boolean;
  /** Takes focus as it turns true: Vega drops focus from faded controls. */
  preferred: boolean;
  onFocus: () => void;
  onPress: () => void;
}) {
  const total = p.durationMs ?? 0;
  const shown = p.targetMs ?? p.positionMs;
  const fraction = p.live ? 1 : total ? Math.min(1, shown / total) : 0;
  const played = {flex: fraction};
  const rest = {flex: 1 - fraction};
  return (
    <>
      <Focusable
        preferred={p.preferred}
        testID="seek-bar"
        label={p.live ? 'Live' : `${clock(shown / 1000)} of ${clock(total / 1000)}`}
        hint={p.live ? 'Live' : 'Plays or pauses; left and right skip'}
        onPress={p.onPress}
        onFocus={p.onFocus}
        style={styles.track}
        focusedStyle={styles.trackFocused}>
        {() => (
          <View style={styles.trackInner}>
            <View style={[styles.fill, played]} />
            <View style={rest} />
          </View>
        )}
      </Focusable>
      <View style={styles.timeRow}>
        {p.live ? (
          <Text style={styles.live}>LIVE</Text>
        ) : (
          <>
            <Text style={styles.time}>{clock(shown / 1000)}</Text>
            {p.targetMs !== undefined ? (
              <Text style={styles.hint}>Select to play from here · Back to return</Text>
            ) : null}
            <Text style={styles.time}>{`-${clock(Math.max(0, total - shown) / 1000)}`}</Text>
          </>
        )}
      </View>
    </>
  );
}

/** `1080p Direct play 8 Mb/s`, or `1080p Auto 3 Mb/s` while Auto picks the rung. */
export const pillLabel = (s: Stream, adjusting: boolean) => {
  if (adjusting) return 'Adjusting…';
  const t = pillText(s);
  return [t.res, t.hdr, t.label, t.bitrate].filter(Boolean).join(' ');
};

interface Row {
  key: string;
  title: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onPress: () => void;
}

/** A button on the controls, telling the screen it holds focus. */
export function ControlButton(p: {title: string; onPress: () => void; onFocus: () => void}) {
  return (
    <Focusable
      label={p.title}
      hint={p.title}
      onPress={p.onPress}
      onFocus={p.onFocus}
      style={styles.control}
      focusedStyle={styles.controlFocused}>
      {(focused) => <Text style={[styles.controlText, focused && styles.dark]}>{p.title}</Text>}
    </Focusable>
  );
}

/** A menu over the controls, its checked row focused as it opens. */
export function Menu(p: {heading: string; rows: Row[]}) {
  return (
    <View style={styles.menu}>
      <Text style={styles.menuHeading}>{p.heading}</Text>
      <ScrollView>
        {p.rows.map((r) => (
          <Focusable
            key={r.key}
            preferred={r.checked}
            disabled={r.disabled}
            label={r.title}
            hint={r.detail}
            onPress={r.onPress}
            style={styles.row}
            focusedStyle={styles.rowFocused}>
            {(focused) => (
              <View>
                <Text style={[styles.rowTitle, focused && styles.dark, r.disabled && styles.dim]}>
                  {`${r.checked ? '✓ ' : '   '}${r.title}`}
                </Text>
                {r.detail ? (
                  <Text style={[styles.rowDetail, focused && styles.dark]}>{r.detail}</Text>
                ) : null}
              </View>
            )}
          </Focusable>
        ))}
      </ScrollView>
    </View>
  );
}

export function qualityRows(s: Stream, pick: Pick, choose: (p: Pick) => void): Row[] {
  return qualityMenu(s, pick).entries.map((e) => ({
    key: String(e.pick),
    title: e.name,
    detail: `${e.detail} · ${e.verdict}`,
    checked: e.checked,
    disabled: e.blocked,
    onPress: () => choose(e.pick),
  }));
}

export const qualityHeading = (s: Stream) =>
  s.away ? 'Away from home' : 'Playing on this Fire TV';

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

/** A card centered over the picture, its first button focused. */
export function Card(p: {
  title: string;
  lines?: string[];
  buttons: {title: string; onPress: () => void}[];
}) {
  return (
    <View style={styles.scrim}>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>{p.title}</Text>
        {(p.lines ?? []).map((l) => (
          <Text key={l} style={styles.cardLine}>
            {l}
          </Text>
        ))}
        <View style={styles.cardButtons}>
          {p.buttons.map((b, i) => (
            <Button key={b.title} title={b.title} preferred={i === 0} onPress={b.onPress} />
          ))}
        </View>
      </View>
    </View>
  );
}

export const styles = sheet({
  screen: {flex: 1, backgroundColor: '#000'},
  fill: {backgroundColor: colors.accent},
  track: {height: 12, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.3)', marginTop: 28},
  trackFocused: {height: 18, borderRadius: 9, backgroundColor: 'rgba(255,255,255,0.45)'},
  trackInner: {flex: 1, flexDirection: 'row', borderRadius: 9, overflow: 'hidden'},
  timeRow: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 20},
  time: {color: colors.text, fontSize: 30},
  hint: {color: colors.secondary, fontSize: 26},
  live: {color: colors.error, fontSize: 30, fontWeight: '700'},
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: gutter,
    paddingBottom: 60,
    paddingTop: 200,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  head: {flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between'},
  titleBox: {flexShrink: 1, marginRight: 40},
  title: {color: colors.text, fontSize: 52, fontWeight: '700'},
  line: {color: colors.secondary, fontSize: 30, marginTop: 6},
  tag: {
    color: colors.ground,
    backgroundColor: colors.text,
    fontSize: 22,
    fontWeight: '700',
    paddingHorizontal: 10,
    borderRadius: 6,
    marginLeft: 20,
  },
  titleRow: {flexDirection: 'row', alignItems: 'center'},
  buttons: {flexDirection: 'row'},
  control: {
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.15)',
    marginLeft: 20,
  },
  controlFocused: {backgroundColor: colors.focus},
  controlText: {color: colors.text, fontSize: 28},
  cueHigh: {bottom: 330},
  cueLow: {bottom: 90},
  hidden: {opacity: 0},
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
    position: 'absolute',
    right: gutter,
    bottom: 300,
    width: 720,
    maxHeight: 700,
    backgroundColor: 'rgba(28,28,36,0.96)',
    borderRadius: 24,
    padding: 24,
  },
  menuHeading: {color: colors.secondary, fontSize: type.small, marginBottom: 12},
  row: {paddingVertical: 14, paddingHorizontal: 20, borderRadius: 12},
  rowFocused: {backgroundColor: colors.focus},
  rowTitle: {color: colors.text, fontSize: type.body},
  rowDetail: {color: colors.secondary, fontSize: type.small, marginLeft: 36},
  dark: {color: colors.ground},
  dim: {opacity: 0.5},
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
  card: {backgroundColor: colors.raised, borderRadius: 28, padding: 60, maxWidth: 1200},
  cardTitle: {color: colors.text, fontSize: type.heading, fontWeight: '700'},
  cardLine: {color: colors.secondary, fontSize: type.body, marginTop: 16},
  cardButtons: {flexDirection: 'row', marginTop: 40},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  big: {color: colors.text, fontSize: 76, fontWeight: '700', textAlign: 'center'},
  sub: {color: colors.secondary, fontSize: 36, marginTop: 20, textAlign: 'center'},
});
