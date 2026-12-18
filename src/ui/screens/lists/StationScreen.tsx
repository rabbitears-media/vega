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
import {Art, StationIdentity} from './art';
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
  const lines = caption(station, now);
  return (
    <View style={styles.page}>
      <View style={styles.identity}>
        <Art model={model} url={art} style={music ? styles.artSquare : styles.art}>
          {art ? null : <StationIdentity name={station.name} big />}
          {program ? (
            <View style={styles.bar}>
              <View style={[styles.barFill, {width: `${fraction * 100}%`}]} />
            </View>
          ) : null}
        </Art>
        <Text numberOfLines={2} style={styles.name}>
          {onNowName(station)}
        </Text>
        {lines.map((line, i) => (
          <Text key={line} style={[styles.line, i === 0 && lines.length > 1 && styles.lineFirst]}>
            {line}
          </Text>
        ))}
        {live ? (
          <FocusRow style={styles.controls}>
            <Button
              title={music ? 'Listen now' : 'Watch now'}
              icon="play"
              primary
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
    paddingTop: 80,
    paddingLeft: gutter,
  },
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  identity: {width: 800, paddingRight: 60},
  art: {width: 720, height: 405, borderRadius: 32},
  artSquare: {width: 480, height: 480, borderRadius: 32},
  name: {color: colors.text, fontSize: 48, fontWeight: '700', lineHeight: 60, marginTop: 28},
  line: {color: colors.dim, fontSize: type.body, marginTop: 6},
  lineFirst: {color: colors.secondary},
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 8,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  barFill: {height: 8, backgroundColor: colors.accent},
  controls: {flexDirection: 'row', marginTop: 36},
  upNext: {flex: 1, paddingRight: gutter},
  heading: {color: colors.text, fontSize: 34, fontWeight: '700'},
  sub: {color: colors.dim, fontSize: type.body, marginTop: 8, marginBottom: 20},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: 14},
  number: {
    color: colors.dim,
    fontSize: type.body,
    width: 56,
    textAlign: 'right',
    marginRight: 24,
  },
  rowTitle: {color: colors.text, fontSize: 30, fontWeight: '500', flex: 1},
  time: {color: colors.dim, fontSize: type.body, marginLeft: 20},
});
