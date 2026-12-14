// Tuning in: a station's identity, what is on and what follows, as the
// schedule says it, and a button that hands the tuning to the player.
// The screen stays current as programs begin and end.
import {NEXT_UP} from '@rabbit-ears/core/copy';
import {
  caption,
  clockAt,
  onNowName,
  programTitle,
  progress,
  stationKey,
  untilMs,
  type Station,
} from '@rabbit-ears/core/stations';
import React, {useEffect, useState} from 'react';
import {Text, View} from 'react-native';
import {StationTuner, handOff, readStations} from '../../../app/lists-stations';
import {playRoute} from '../../../app/watch';
import {Button, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import type {Params} from '../../routes';
import {useMusicPlayer} from '../music/context';
import {colors, gutter, type, sheet} from '../../theme';
import {Art} from './art';
import {useLive} from './use-live';

const TICK_MS = 5000;

export function StationScreen({params}: {params: Params}) {
  const model = useModel();
  const nav = useNav();
  const player = useMusicPlayer();
  const id = params.id;
  const {value, reload} = useLive(
    model,
    async (replica, profileId) =>
      (await readStations(replica, profileId, {stationId: id, zone: model.serverZone}))[0] ?? null,
    ['stations', 'library', 'playlists'],
    id,
  );
  const [now, setNow] = useState(Date.now());
  const [tuning, setTuning] = useState(false);
  const wake = value ? untilMs(value.onAir.now?.endsAt ?? value.onAir.next?.startsAt) : undefined;
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(tick);
  }, []);
  // The program on ends, or the next begins: read what is on again.
  useEffect(() => {
    if (wake === undefined) return;
    const timer = setTimeout(reload, wake);
    return () => clearTimeout(timer);
  }, [wake, reload]);
  if (value === undefined) return <Text style={styles.empty}>Loading…</Text>;
  if (value === null) return <Text style={styles.empty}>This station isn’t available.</Text>;
  const station = value;
  const music = station.kind === 'music';
  const live = station.onAir.status === 'on_air';
  const tune = async () => {
    setTuning(true);
    try {
      const tuner = new StationTuner({
        api: model.api,
        replica: model.session!.replica,
        profileId: model.profile!.id,
        station,
        zone: model.serverZone,
      });
      const tuned = await tuner.tune();
      if (tuned.state !== 'on_air') return reload();
      if (music) {
        if (!player) return;
        await player.tune(station.id, station.name, tuned);
        nav.push({name: 'now-playing'});
        return;
      }
      handOff(station.id, tuned);
      nav.push(playRoute({stationId: station.id}));
    } catch (e) {
      model.fail('lists.tune', e, 'Couldn’t tune in.');
    } finally {
      setTuning(false);
    }
  };
  const program = station.onAir.now;
  const fraction = progress(program, now);
  const art = station.imageUrl ?? stationKey(station);
  return (
    <View style={styles.page}>
      <View style={styles.identity}>
        <Art model={model} url={art} style={music ? styles.artSquare : styles.art}>
          {art ? null : <Text style={styles.artName}>{station.name}</Text>}
        </Art>
        <Text numberOfLines={2} style={styles.name}>
          {onNowName(station)}
        </Text>
        {caption(station, now).map((line) => (
          <Text key={line} style={styles.line}>
            {line}
          </Text>
        ))}
        {program ? (
          <View style={styles.bar}>
            <View style={[styles.barFill, {width: `${fraction * 100}%`}]} />
          </View>
        ) : null}
        {live ? (
          <FocusRow style={styles.controls}>
            <Button
              title={music ? 'Listen now' : 'Watch now'}
              preferred
              disabled={tuning}
              hint="Joins the station where it is"
              onPress={tune}
            />
          </FocusRow>
        ) : null}
      </View>
      <Upcoming station={station} />
    </View>
  );
}

function Upcoming({station}: {station: Station}) {
  const music = station.kind === 'music';
  const rows = station.onAir.upNext;
  return (
    <View style={styles.upNext}>
      <Text style={styles.heading}>{NEXT_UP}</Text>
      <Text style={styles.sub}>{`On ${station.name}. The station sets the order.`}</Text>
      {rows.length ? (
        rows.map((p, i) => (
          <View key={`${p.itemId}-${p.startsAt}-${i}`} style={styles.row}>
            <Text style={styles.number}>{String(i + 1)}</Text>
            <Text numberOfLines={1} style={styles.rowTitle}>
              {programTitle(p)}
            </Text>
            {music ? null : <Text style={styles.time}>{clockAt(p.startsAt)}</Text>}
          </View>
        ))
      ) : (
        <Text style={styles.sub}>Nothing scheduled.</Text>
      )}
    </View>
  );
}

const styles = sheet({
  page: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.ground,
    paddingTop: 140,
    paddingLeft: gutter,
  },
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  identity: {width: 800, paddingRight: 60},
  art: {width: 720, height: 405, justifyContent: 'center'},
  artSquare: {width: 480, height: 480, justifyContent: 'center'},
  artName: {
    color: colors.text,
    fontSize: type.heading,
    fontWeight: '700',
    textAlign: 'center',
    padding: 24,
  },
  name: {color: colors.text, fontSize: 56, fontWeight: '700', marginTop: 28},
  line: {color: colors.secondary, fontSize: type.body, marginTop: 8},
  bar: {height: 8, borderRadius: 4, backgroundColor: colors.raised, marginTop: 24, width: 720},
  barFill: {height: 8, borderRadius: 4, backgroundColor: colors.accent},
  controls: {flexDirection: 'row', marginTop: 36},
  upNext: {flex: 1, paddingRight: gutter},
  heading: {color: colors.text, fontSize: 52, fontWeight: '700'},
  sub: {color: colors.secondary, fontSize: type.body, marginTop: 8, marginBottom: 20},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: 16},
  number: {
    color: colors.secondary,
    fontSize: type.body,
    width: 56,
    textAlign: 'right',
    marginRight: 24,
  },
  rowTitle: {color: colors.text, fontSize: 32, fontWeight: '600', flex: 1},
  time: {color: colors.secondary, fontSize: type.body, marginLeft: 20},
});
