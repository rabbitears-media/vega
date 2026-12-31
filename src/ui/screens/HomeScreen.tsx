// Home: the server's rows for the profile, arranged and brought up to date by
// the replica, drawn at once from the last answer kept.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {Defs, LinearGradient, Rect, Stop, Svg} from '@amazon-devices/react-native-svg';
import type {Schemas} from '@rabbit-ears/core';
import {artKey} from '@rabbit-ears/core/artwork';
import {CONTINUE_WATCHING} from '@rabbit-ears/core/copy';
import {join} from '@rabbit-ears/core/format';
import {MIN_WAIT_MS, localDate, untilMs} from '@rabbit-ears/core/stations';
import React, {
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {FlatList, Image, ScrollView, StyleSheet, Text, View} from 'react-native';
import {
  HomeModel,
  entryStep,
  entrySub,
  entryTitle,
  progressing,
  rowName,
  type HomeRow,
  type Progressing,
} from '../../app/home';
import type {AppModel} from '../../app/model';
import {playRoute} from '../../app/watch';
import {gated, onWatch} from '../../app/watch-changes';
import {Button, FocusRow, Shown} from '../focus';
import {useSessionModel, useStaticModel} from '../model-context';
import {useNav} from '../nav';
import {usePlayKey} from '../play-key';
import {useReady} from '../ready';
import {colors, sheet, type} from '../theme';
import {Tile, type Shape} from './library/Tile';
import {StationTile} from './lists/tiles';
import {useReplicaChanges, useShownGate} from './lists/use-live';

/** A HomeModel for the active profile, loading again as the replica changes. */
function useHome(model: AppModel): HomeModel | undefined {
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  const home = useMemo(
    () =>
      replica && profileId
        ? new HomeModel({api: model.api, replica, base: model.base!, profileId})
        : undefined,
    [model, replica, profileId],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const gate = useShownGate();
  useEffect(() => {
    if (!home || !replica) return;
    const off = home.subscribe(redraw);
    home.load().catch((e) => model.fail('home.load', e));
    // A change to a title Home shows moves its watch rows at once; to any other of the profile's, within a minute.
    const refresh = () => home.reloadWatchRows().catch((e) => model.fail('home.load', e));
    const offWatch = onWatch(
      replica,
      {shows: (id) => home.shows(id), item: refresh, aggregate: refresh},
      gated(gate),
    );
    return () => {
      off();
      offWatch();
    };
  }, [home, replica, model, gate]);
  useReplicaChanges(
    replica,
    ['library', 'playlists', 'stations', 'household', 'favorites'],
    () => home?.load().catch((e) => model.fail('home.load', e)),
    500,
  );
  useOnNowClock(home, model);
  return home;
}

/**
 * Asks for the On now row again at the soonest start or end of a program it shows, and for all
 * of Home once the local day turns: by one timer while shown, and on showing again once its
 * moment has passed.
 */
function useOnNowClock(home: HomeModel | undefined, model: AppModel) {
  const shown = useContext(Shown);
  const rows = home?.rows;
  const day = useRef(localDate());
  /** When, on this device's clock, the timer armed last was to fire. */
  const due = useRef<number | undefined>(undefined);
  // An ask that fails leaves rows as they were, so its settling arms the next timer.
  const [settled, rearm] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!home || !shown) return;
    const wake = () => {
      due.current = undefined;
      const today = localDate();
      // The day counts as turned until the server answers for it.
      const ask =
        today !== day.current
          ? home.load().then((answered) => {
              if (answered) day.current = today;
            })
          : home.reloadWatchRows(['on_now']);
      ask.catch((e) => model.fail('home.load', e)).finally(rearm);
    };
    if (due.current !== undefined && Date.now() >= due.current) {
      wake();
      return;
    }
    const now = new Date();
    // By the server's clock; a moment past waits MIN_WAIT_MS, and is left out.
    const moments = (rows ?? [])
      .filter((r) => r.kind === 'on_now')
      .flatMap((r) => r.entries.flatMap((e) => [e.station?.onAir.now, e.station?.onAir.next]))
      .flatMap((p) => (p ? [untilMs(p.startsAt)!, untilMs(p.endsAt)!] : []))
      .filter((ms) => ms > MIN_WAIT_MS);
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const wait = Math.min(midnight - now.getTime(), ...moments);
    due.current = now.getTime() + wait;
    const timer = setTimeout(wake, wait);
    return () => clearTimeout(timer);
  }, [home, shown, rows, model, settled]);
}

export function HomeScreen() {
  const model = useSessionModel();
  const home = useHome(model);
  useReady(home?.loaded && 'home');
  if (!home?.loaded) return <Text style={styles.empty}>Loading…</Text>;
  if (!home.rows.length)
    return <Text style={styles.empty}>Nothing here yet. Add some media on your server.</Text>;
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      {home.rows.map((row, i) => (
        <Row key={`${row.kind}-${row.occasion?.id ?? i}`} row={row} first={i === 0} />
      ))}
    </ScrollView>
  );
}

function Row({row, first}: {row: HomeRow; first: boolean}) {
  const nav = useNav();
  switch (row.kind) {
    case 'continue_watching':
      return <Progress row={row} first={first} />;
    case 'next_up':
      return <Strip title={rowName(row)} row={row} shape="wide" first={first} />;
    case 'on_now':
      return <Strip title={rowName(row)} row={row} first={first} onNow />;
    case 'occasion':
      return (
        <Strip
          title={rowName(row)}
          row={row}
          first={first}
          seeAll={
            row.occasion && (
              <Button
                title="See all"
                label={`See all ${row.occasion.name}`}
                hint="Opens the full list"
                onPress={() => nav.push({name: 'occasion', params: {id: row.occasion!.id}})}
              />
            )
          }
        />
      );
    case 'new_videos':
      return <Strip title={rowName(row)} row={row} shape="wide" first={first} />;
    default:
      return <Strip title={rowName(row)} row={row} first={first} />;
  }
}

/** The title in progress as a hero, then the rest, wide, under Also in progress. */
function Progress({row, first}: {row: HomeRow; first: boolean}) {
  const [hero, ...also] = row.entries;
  const card = progressing(hero, true);
  return (
    <>
      {card ? <Hero card={card} preferred={first} /> : null}
      {also.length ? (
        <Strip
          title="Also in progress"
          row={{...row, entries: also}}
          shape="wide"
          progress
          first={false}
        />
      ) : null}
    </>
  );
}

function Hero({card, preferred}: {card: Progressing; preferred: boolean}) {
  const model = useStaticModel();
  const nav = useNav();
  const source = model.image(card.art);
  // Vega's SVG mis-sizes percentages, so the scrim is drawn to the hero's measured size.
  const [size, setSize] = useState({width: 0, height: 0});
  return (
    <View
      style={styles.hero}
      onLayout={(e) =>
        setSize({width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height})
      }>
      {source ? (
        <Image source={source} style={StyleSheet.absoluteFill} aria-hidden resizeMode="cover" />
      ) : null}
      <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height} aria-hidden>
        <Defs>
          <LinearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0.2" stopColor={SCRIM} stopOpacity={0} />
            <Stop offset="0.8" stopColor={SCRIM} stopOpacity={0.8} />
          </LinearGradient>
        </Defs>
        <Rect width={size.width} height={size.height} fill="url(#scrim)" />
      </Svg>
      <View style={styles.copy}>
        <Text style={styles.eyebrow}>{CONTINUE_WATCHING}</Text>
        <Text numberOfLines={1} style={styles.heading}>
          {card.title}
        </Text>
        {card.line ? <Text style={styles.line}>{card.line}</Text> : null}
        {card.place ? (
          <Text numberOfLines={1} style={styles.line}>
            {card.place}
          </Text>
        ) : null}
        <FocusRow style={styles.actions}>
          <Button
            primary
            icon="play-filled"
            title="Resume"
            hint={`Resumes ${card.title}`}
            preferred={preferred}
            onPress={() => nav.push(playRoute(card.play))}
          />
          <Button
            title="Details"
            hint={`Opens ${card.title}`}
            onPress={() => nav.push(card.open)}
          />
        </FocusRow>
      </View>
      {card.fraction ? (
        <View style={styles.track}>
          <View style={[styles.progress, {width: `${card.fraction * 100}%`}]} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * A titled row of the entries' tiles, posters unless `shape` says otherwise,
 * with `seeAll` after the last, centered on the row.
 */
function Strip(p: {
  title: string;
  row: HomeRow;
  first: boolean;
  shape?: Shape;
  progress?: boolean;
  seeAll?: ReactNode;
  /** Its entries are stations, with what is on. */
  onNow?: boolean;
}) {
  return (
    <FocusRow style={styles.row}>
      <Text style={styles.rowTitle}>{p.title}</Text>
      <FlatList
        horizontal
        data={p.row.entries}
        keyExtractor={(e, i) =>
          e.item?.id ?? e.video?.id ?? e.playlist?.id ?? e.station?.id ?? String(i)
        }
        renderItem={({item, index}) =>
          item.station && p.onNow ? (
            <StationTile station={item.station} onNow preferred={p.first && index === 0} />
          ) : (
            <EntryTile
              entry={item}
              shape={p.shape}
              progress={p.progress}
              playKey={p.progress || p.row.kind === 'next_up'}
              preferred={p.first && index === 0}
            />
          )
        }
        ListFooterComponent={p.seeAll ? <View style={styles.seeAll}>{p.seeAll}</View> : null}
        contentContainerStyle={styles.list}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={3}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews
      />
    </FocusRow>
  );
}

function EntryTile({
  entry,
  shape = 'poster',
  progress,
  playKey,
  preferred,
}: {
  entry: Schemas['HomeEntry'];
  shape?: Shape;
  /** Under Also in progress, a tile says what is left rather than what it is. */
  progress?: boolean;
  /** Play/Pause plays the title in progress or up next, as Resume does; elsewhere as its menu would. */
  playKey?: boolean;
  preferred: boolean;
}) {
  const nav = useNav();
  const plays = usePlayKey();
  const card = progressing(entry, false);
  const {item, video} = entry;
  const art = item ? artKey(item, shape === 'wide') : video?.posterUrl;
  return (
    <Tile
      title={entryTitle(entry)}
      line={progress && card ? join(card.line, card.place) : entrySub(entry)}
      art={art}
      shape={shape}
      step={entryStep(entry)}
      progress={card?.fraction}
      onPlayKey={
        playKey && card
          ? () => nav.push(playRoute(card.play))
          : item
          ? plays.title(item.id)
          : video
          ? plays.video(video)
          : entry.playlist && plays.playlist(entry.playlist.id)
      }
      preferred={preferred}
      onPress={() =>
        card
          ? nav.push(card.open)
          : entry.playlist && nav.push({name: 'playlist', params: {id: entry.playlist.id}})
      }
    />
  );
}

/** Dark blue of the hero's scrim, as on Android TV. */
const SCRIM = '#0A101A';

const styles = sheet({
  page: {flex: 1},
  content: {paddingTop: 90, paddingBottom: 80},
  empty: {color: colors.secondary, fontSize: type.heading, margin: 96},
  hero: {
    height: 480,
    marginHorizontal: 80,
    marginBottom: 24,
    borderRadius: 32,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    padding: 64,
    backgroundColor: '#17304A',
  },
  copy: {gap: 4},
  eyebrow: {color: colors.accent, fontSize: 24, fontWeight: '700'},
  heading: {color: colors.text, fontSize: 72, fontWeight: '700', lineHeight: 88},
  line: {color: colors.secondary, fontSize: 32},
  actions: {flexDirection: 'row', marginTop: 24},
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 8,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  progress: {height: 8, backgroundColor: colors.accent},
  row: {marginTop: 16},
  rowTitle: {color: colors.text, fontSize: 32, fontWeight: '500', lineHeight: 40, paddingLeft: 80},
  // Room for a tile's lift, which the list would clip.
  list: {paddingHorizontal: 80, paddingVertical: 24},
  seeAll: {flex: 1, justifyContent: 'center'},
});
