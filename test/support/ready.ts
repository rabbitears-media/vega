// The readiness markers the app writes to the device log, as the screenshot script reads them.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import * as kepler from '@amazon-devices/react-native-kepler';

const {logged} = kepler as unknown as {logged: string[]};
const TAG = '[rabbit-ears-ready] ';

/** The markers logged since the last call, in order. */
export function takeMarkers(): string[] {
  const out = logged.filter((l) => l.startsWith(TAG)).map((l) => l.slice(TAG.length));
  logged.length = 0;
  return out;
}
