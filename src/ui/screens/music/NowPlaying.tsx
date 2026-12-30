// Now playing: the song, its place in the track, the transport and Up next.
// Selecting the art turns it over to the file's details and back.
import {audioDetails, clock} from '@rabbit-ears/core/format';
import React, {useEffect, useRef, useState} from 'react';
import {Dimensions, ScrollView, StyleSheet, Text, View} from 'react-native';
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {Defs, LinearGradient, Rect, Stop, Svg} from '@amazon-devices/react-native-svg';
import {StarButton} from '../../controls';
import {Button, Focusable} from '../../focus';
import {useNav} from '../../nav';
import {colors, type, sheet} from '../../theme';
import {useMusicPlayer, useMusicSelect} from './context';
import {useCatalog, useFavorites} from './hooks';
import {Art, BareButton, LIT_DETAIL} from './parts';
import {useReady} from '../../ready';

/** Up next shows this many of the songs after the one playing. */
const UP_NEXT = 8;
/** Android TV's warm corner of the backdrop. */
const WARM = '#2d2326';
const REPEAT = {off: 'Repeat: Off', all: 'Repeat: All', one: 'Repeat: One'};

/** Reads each part of the state on its own, so the position's ticks draw only Progress again. */
export function NowPlaying() {
  const nav = useNav();
  const player = useMusicPlayer();
  const song = useMusicSelect((s) => s.song);
  const audio = useMusicSelect((s) => s.audio);
  const station = useMusicSelect((s) => s.station);
  const playing = useMusicSelect((s) => s.playing);
  const shuffle = useMusicSelect((s) => s.shuffle);
  const repeat = useMusicSelect((s) => s.repeat);
  const alert = useMusicSelect((s) => s.alert);
  const from = useMusicSelect((s) => s.from);
  const upNext = useMusicSelect((s) => s.upNext);
  const favorites = useFavorites(useCatalog());
  const [details, setDetails] = useState(false);
  const had = useRef(false);
  useReady(!!player && !!song && `now-playing ${song.id}`);

  // Stop, or the queue running out, leaves nothing to show.
  useEffect(() => {
    if (song) had.current = true;
    else if (had.current) nav.pop();
  }, [song, nav]);

  if (!player || !song)
    return (
      <View style={styles.page}>
        <Text style={styles.nothing}>Nothing is playing</Text>
      </View>
    );
  const starred = favorites.has(song.id);
  const groups = audio ? audioDetails(audio) : [];
  return (
    <View style={styles.page}>
      <Backdrop />
      <View style={styles.now}>
        {audio ? (
          <Focusable
            label={details ? 'File details' : 'Album art'}
            hint={details ? 'Shows the album art' : 'Shows file details'}
            style={styles.art}
            focusedStyle={styles.artFocused}
            onPress={() => setDetails(!details)}>
            {() =>
              details ? (
                <View style={styles.details}>
                  {groups.map((g) => (
                    <View key={g.title} style={styles.group}>
                      <Text style={styles.groupTitle}>{g.title}</Text>
                      {g.rows.map((r) => (
                        <View key={r.label} style={styles.detail}>
                          <Text style={styles.label}>{r.label}</Text>
                          <Text
                            style={[
                              styles.value,
                              r.tone === 'ok' && styles.ok,
                              r.tone === 'warn' && styles.warn,
                            ]}>
                            {r.value}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              ) : (
                <Art path={song.posterUrl} size={500} radius={20} label={song.albumTitle} />
              )
            }
          </Focusable>
        ) : (
          <Art path={song.posterUrl} size={500} radius={20} label={song.albumTitle} />
        )}
        <Text numberOfLines={2} style={styles.title}>
          {song.title}
        </Text>
        <Text numberOfLines={1} style={styles.artist}>
          {song.artistName}
        </Text>
        <Text numberOfLines={1} style={styles.album}>
          {song.albumTitle}
        </Text>
        {station ? null : <Progress length={song.durationMs} />}
        <View style={styles.controls}>
          {station ? null : (
            <>
              <Button
                iconOnly
                round
                icon="skip-back-filled"
                title="Previous"
                hint="Plays the previous song"
                onPress={() => player.previous()}
              />
              <Button
                iconOnly
                round
                icon={playing ? 'pause-filled' : 'play-filled'}
                title={playing ? 'Pause' : 'Play'}
                hint={playing ? 'Pauses the song' : 'Plays the song'}
                preferred
                onPress={() => player.toggle()}
              />
              <Button
                iconOnly
                round
                icon="skip-forward-filled"
                title="Next"
                hint="Plays the next song"
                onPress={() => player.next()}
              />
              <Button
                iconOnly
                round
                icon="shuffle"
                title={shuffle ? 'Shuffle: On' : 'Shuffle: Off'}
                hint="Turns shuffle on or off"
                tint={shuffle ? colors.accent : undefined}
                onPress={() => player.setShuffle(!shuffle)}
              />
              <Button
                iconOnly
                round
                icon={repeat === 'one' ? 'repeat-1' : 'repeat'}
                title={REPEAT[repeat]}
                hint="Changes the repeat mode"
                tint={repeat !== 'off' ? colors.accent : undefined}
                onPress={() => player.cycleRepeat()}
              />
              <StarButton
                round
                on={starred}
                label={starred ? 'Starred' : 'Star'}
                hint={starred ? 'Takes the star off' : 'Puts a star on it'}
                onPress={() => favorites.toggle(song.id)}
              />
            </>
          )}
          <Button
            iconOnly
            round
            icon="square-filled"
            title="Stop"
            hint="Stops playback"
            preferred={!!station}
            onPress={() => player.stop()}
          />
        </View>
        {alert ? (
          <Focusable label={alert} hint="Dismisses this" onPress={() => player.dismissAlert()}>
            {() => <Text style={styles.error}>{alert}</Text>}
          </Focusable>
        ) : null}
      </View>
      <View style={styles.next}>
        <View style={styles.nextHeader}>
          <Text style={styles.heading}>Up next</Text>
          {upNext.length ? (
            <Button
              round
              title="Clear"
              hint="Clears Up next"
              onPress={() => player.clearUpNext()}
            />
          ) : null}
        </View>
        <Text style={styles.from}>{`Playing from ${from}`}</Text>
        <ScrollView style={styles.list}>
          {upNext.slice(0, UP_NEXT).map((entry, index) => (
            <View key={`${index}-${entry.id}`} style={styles.entry}>
              <Focusable
                label={entry.title}
                hint="Plays it now"
                style={styles.entryLine}
                focusedStyle={styles.entryFocused}
                onPress={() => player.jump(entry)}>
                {(focused) => (
                  <>
                    <Text style={[styles.index, focused && styles.litDetail]}>{index + 1}</Text>
                    <Text numberOfLines={1} style={[styles.entryTitle, focused && styles.onFocus]}>
                      {entry.title}
                    </Text>
                    <Text style={[styles.length, focused && styles.litDetail]}>
                      {entry.durationMs ? clock(entry.durationMs / 1000) : ''}
                    </Text>
                  </>
                )}
              </Focusable>
              <BareButton
                icon="x"
                label={`Remove ${entry.title} from Up next`}
                hint="Removes it"
                onPress={() => player.removeFromUpNext(entry)}
              />
            </View>
          ))}
          {!upNext.length ? <Text style={styles.from}>Nothing after this</Text> : null}
        </ScrollView>
      </View>
    </View>
  );
}

/** The song's place in the track, drawn again on each of the position's ticks. */
function Progress({length}: {length?: number}) {
  const positionMs = useMusicSelect((s) => s.positionMs);
  const durationMs = useMusicSelect((s) => s.durationMs);
  const duration = length ?? durationMs ?? 0;
  const position = Math.min(positionMs, duration || positionMs);
  return (
    <>
      <View style={styles.track}>
        <View
          testID="progress"
          style={[
            styles.fill,
            {width: `${duration ? Math.min(100, (position / duration) * 100) : 0}%`},
          ]}
        />
      </View>
      <View style={styles.times}>
        <Text style={styles.time}>{clock(position / 1000)}</Text>
        <Text style={styles.time}>{`-${clock(Math.max(0, duration - position) / 1000)}`}</Text>
      </View>
    </>
  );
}

/** Android TV's backdrop: a warm corner fading to the ground. */
function Backdrop() {
  const screen = Dimensions.get('window');
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* Vega's SVG mis-sizes percentages; the whole screen is the window. */}
      <Svg width={screen.width} height={screen.height} aria-hidden>
        <Defs>
          <LinearGradient id="backdrop" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={WARM} />
            <Stop offset="1" stopColor={colors.ground} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width={screen.width} height={screen.height} fill="url(#backdrop)" />
      </Svg>
    </View>
  );
}

const styles = sheet({
  page: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.ground,
    paddingHorizontal: 80,
    paddingTop: 60,
  },
  nothing: {
    color: colors.secondary,
    fontSize: type.heading,
    alignSelf: 'center',
    flex: 1,
    textAlign: 'center',
    marginTop: 200,
  },
  now: {width: 760, marginRight: 96},
  art: {width: 500, height: 500},
  artFocused: {transform: [{scale: 1.05}]},
  details: {width: 500, height: 500, backgroundColor: colors.raised, borderRadius: 20, padding: 28},
  group: {marginBottom: 14},
  groupTitle: {color: colors.text, fontSize: type.small, fontWeight: '700'},
  detail: {flexDirection: 'row', justifyContent: 'space-between'},
  label: {color: colors.secondary, fontSize: type.small},
  value: {color: colors.text, fontSize: type.small},
  ok: {color: colors.ok},
  warn: {color: colors.accent},
  title: {
    color: colors.text,
    fontSize: 60,
    lineHeight: 72,
    minHeight: 144,
    fontWeight: '700',
    marginTop: 32,
  },
  artist: {color: colors.secondary, fontSize: 32, fontWeight: '600'},
  album: {color: colors.secondary, fontSize: 30},
  track: {
    height: 8,
    backgroundColor: colors.tonal,
    borderRadius: 4,
    marginTop: 28,
    overflow: 'hidden',
  },
  fill: {height: 8, backgroundColor: colors.accent},
  times: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 8},
  time: {color: colors.secondary, fontSize: 30},
  controls: {flexDirection: 'row', alignItems: 'center', marginTop: 24},
  error: {color: colors.error, fontSize: type.small, marginTop: 16},
  next: {flex: 1},
  nextHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  heading: {color: colors.text, fontSize: 52, fontWeight: '700'},
  from: {color: colors.secondary, fontSize: 30, marginTop: 4, marginBottom: 28},
  list: {flex: 1},
  entry: {flexDirection: 'row', alignItems: 'center'},
  entryLine: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 18,
    paddingHorizontal: 16,
    borderRadius: 20,
  },
  entryFocused: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  index: {color: colors.secondary, fontSize: 30, width: 56, textAlign: 'right', marginRight: 24},
  length: {color: colors.secondary, fontSize: 30, marginLeft: 24},
  entryTitle: {flex: 1, color: colors.text, fontSize: 32, fontWeight: '600'},
  onFocus: {color: colors.ground},
  litDetail: {color: LIT_DETAIL},
});
