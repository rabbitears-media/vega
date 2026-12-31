// Device-log lines, `[rabbit-ears-ready] <marker>`, that say a screen's content is in place, so
// scripts/screenshots.sh waits for each screen rather than a fixed time.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {KPLogger} from '@amazon-devices/react-native-kepler';
import {useContext, useEffect} from 'react';
import {Shown} from './focus';

const log = new KPLogger('rabbit-ears-ready');
let last: string | undefined;

/**
 * Logs marker each time it turns truthy or changes, or its screen shows again, and again once the
 * device's log suppression has passed: a screen's images can flood the shared tag past its
 * lines-per-second limit, which drops every line of it for a second. A screen kept hidden logs
 * nothing: it is not in place.
 */
export function useReady(marker: string | false | null | undefined) {
  const shown = useContext(Shown);
  useEffect(() => {
    if (!marker || !shown) return;
    last = marker;
    log.info(marker);
    const again = setTimeout(() => log.info(marker), 2000);
    return () => clearTimeout(again);
  }, [marker, shown]);
}

/** Logs the latest marker again: the device log drops what the app logs in its first moments. */
export function relogReady() {
  if (last) log.info(last);
}
