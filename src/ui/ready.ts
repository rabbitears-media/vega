// Device-log lines, `[rabbit-ears-ready] <marker>`, that say a screen's content is in place, so
// scripts/screenshots.sh waits for each screen rather than a fixed time.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {KPLogger} from '@amazon-devices/react-native-kepler';
import {useEffect} from 'react';

const log = new KPLogger('rabbit-ears-ready');

/** Logs marker each time it turns truthy or changes. */
export function useReady(marker: string | false | null | undefined) {
  useEffect(() => {
    if (marker) log.info(marker);
  }, [marker]);
}
