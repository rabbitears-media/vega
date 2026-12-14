// Now playing: the song, its place in the track, the transport and Up next.
// Selecting the art turns it over to the file's details and back.
import {audioDetails, clock} from '@rabbit-ears/core/format';
import React, {useEffect, useRef, useState} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {Button, Focusable} from '../../focus';
import {useNav} from '../../nav';
import {colors, gutter, type, sheet} from '../../theme';
import {useMusicPlayer, useMusicState} from './context';
import {useCatalog, useFavorites} from './hooks';
import {Art} from './parts';
import {useReady} from '../../ready';

/** Up next shows this many of the songs after the one playing. */
const UP_NEXT = 8;
const REPEAT = {off: 'Repeat: Off', all: 'Repeat: All', one: 'Repeat: One'};

export function NowPlaying() {
  const nav = useNav();
  const player = useMusicPlayer();
  const state = useMusicState();
  const favorites = useFavorites(useCatalog());
  const [details, setDetails] = useState(false);
  const had = useRef(false);
  const {song} = state;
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
  const duration = song.durationMs ?? state.durationMs ?? 0;
  const position = Math.min(state.positionMs, duration || state.positionMs);
  const starred = favorites.has(song.id);
  const groups = state.audio ? audioDetails(state.audio) : [];
  return (
    <View style={styles.page}>
      <View style={styles.now}>
        {state.audio ? (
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
                <Art path={song.posterUrl} size={500} label={song.albumTitle} />
              )
            }
          </Focusable>
        ) : (
          <Art path={song.posterUrl} size={500} label={song.albumTitle} />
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
        {state.station ? null : (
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
              <Text style={styles.time}>{`-${clock(
                Math.max(0, duration - position) / 1000,
              )}`}</Text>
            </View>
          </>
        )}
        {state.station ? (
          <View style={styles.controls}>
            <Button title="Stop" preferred onPress={() => player.stop()} />
          </View>
        ) : (
          <>
            <View style={styles.controls}>
              <Button title="Previous" onPress={() => player.previous()} />
              <Button
                title={state.playing ? 'Pause' : 'Play'}
                preferred
                onPress={() => player.toggle()}
              />
              <Button title="Next" onPress={() => player.next()} />
            </View>
            <View style={styles.controls}>
              <Button
                title={state.shuffle ? 'Shuffle: On' : 'Shuffle: Off'}
                onPress={() => player.setShuffle(!state.shuffle)}
              />
              <Button title={REPEAT[state.repeat]} onPress={() => player.cycleRepeat()} />
              <Button
                title={starred ? '★ Starred' : '☆ Star'}
                onPress={() => favorites.toggle(song.id)}
              />
              <Button title="Stop" onPress={() => player.stop()} />
            </View>
          </>
        )}
        {state.alert ? (
          <Focusable
            label={state.alert}
            hint="Dismisses this"
            onPress={() => player.dismissAlert()}>
            {() => <Text style={styles.error}>{state.alert}</Text>}
          </Focusable>
        ) : null}
      </View>
      <View style={styles.next}>
        <View style={styles.nextHeader}>
          <Text style={styles.heading}>Up next</Text>
          {state.upNext.length ? (
            <Button title="Clear" onPress={() => player.clearUpNext()} />
          ) : null}
        </View>
        <Text style={styles.from}>{`Playing from ${state.from}`}</Text>
        <ScrollView>
          {state.upNext.slice(0, UP_NEXT).map((entry, index) => (
            <View key={`${index}-${entry.id}`} style={styles.entry}>
              <Focusable
                label={entry.title}
                hint="Plays it now"
                style={styles.entryLine}
                focusedStyle={styles.entryFocused}
                onPress={() => player.jump(entry)}>
                {(focused) => (
                  <>
                    <Text style={[styles.index, focused && styles.onFocus]}>{index + 1}</Text>
                    <Text numberOfLines={1} style={[styles.entryTitle, focused && styles.onFocus]}>
                      {entry.title}
                    </Text>
                    <Text style={[styles.index, focused && styles.onFocus]}>
                      {entry.durationMs ? clock(entry.durationMs / 1000) : ''}
                    </Text>
                  </>
                )}
              </Focusable>
              <Focusable
                label={`Remove ${entry.title} from Up next`}
                hint="Removes it"
                style={styles.remove}
                focusedStyle={styles.removeFocused}
                onPress={() => player.removeFromUpNext(entry)}>
                {(focused) => (
                  <Text style={[styles.removeText, focused && styles.onFocus]}>Remove</Text>
                )}
              </Focusable>
            </View>
          ))}
          {!state.upNext.length ? <Text style={styles.from}>Nothing after this</Text> : null}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = sheet({
  page: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.ground,
    paddingHorizontal: gutter,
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
  artFocused: {transform: [{scale: 1.03}]},
  details: {width: 500, height: 500, backgroundColor: colors.raised, borderRadius: 20, padding: 28},
  group: {marginBottom: 14},
  groupTitle: {color: colors.text, fontSize: type.small, fontWeight: '700'},
  detail: {flexDirection: 'row', justifyContent: 'space-between'},
  label: {color: colors.secondary, fontSize: type.small},
  value: {color: colors.text, fontSize: type.small},
  ok: {color: '#5fd38d'},
  warn: {color: colors.accent},
  title: {color: colors.text, fontSize: type.title * 0.8, fontWeight: '700', marginTop: 24},
  artist: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  album: {color: colors.secondary, fontSize: type.body},
  track: {
    height: 8,
    backgroundColor: colors.raised,
    borderRadius: 4,
    marginTop: 24,
    overflow: 'hidden',
  },
  fill: {height: 8, backgroundColor: colors.accent},
  times: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 8},
  time: {color: colors.secondary, fontSize: type.small},
  controls: {flexDirection: 'row', marginTop: 20},
  error: {color: colors.error, fontSize: type.small, marginTop: 16},
  next: {flex: 1},
  nextHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  heading: {color: colors.text, fontSize: type.heading, fontWeight: '700'},
  from: {color: colors.secondary, fontSize: type.body, marginVertical: 16},
  entry: {flexDirection: 'row', alignItems: 'center', marginBottom: 6},
  entryLine: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  entryFocused: {backgroundColor: colors.focus},
  index: {color: colors.secondary, fontSize: type.small, width: 72, textAlign: 'center'},
  entryTitle: {flex: 1, color: colors.text, fontSize: type.body, fontWeight: '600'},
  onFocus: {color: colors.ground},
  remove: {paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12, marginLeft: 8},
  removeFocused: {backgroundColor: colors.focus},
  removeText: {color: colors.secondary, fontSize: type.small},
});
