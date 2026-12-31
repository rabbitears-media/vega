// Tuning in at a station: the player for a video station, the music player and Now playing for
// a music one. The tuning screen's Watch now and a focused tile's Play key both tune this way.
import type {Station} from '@rabbit-ears/core/stations';
import {useRef, useState} from 'react';
import {StationTuner, handOff} from '../../../app/lists-stations';
import {playRoute} from '../../../app/watch';
import {useStaticModel} from '../../model-context';
import {useNav} from '../../nav';
import {useMusicPlayer} from '../music/context';

/** `tune` tunes in at the station; `offAir` runs when the server finds it off the air. */
export function useTune(station: Station | undefined, offAir?: () => void) {
  const model = useStaticModel();
  const nav = useNav();
  const player = useMusicPlayer();
  const [tuning, setTuning] = useState(false);
  const running = useRef(false);
  const tune = async () => {
    if (!station || running.current) return;
    running.current = true;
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
      if (tuned.state !== 'on_air') return offAir?.();
      if (station.kind === 'music') {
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
      running.current = false;
      setTuning(false);
    }
  };
  return {tune, tuning};
}
