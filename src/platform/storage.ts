// What the device keeps across launches outside the replica: the server, its
// token and the household last read. MMKV, encrypted; Vega offers apps no
// keychain, so the key only keeps the file unreadable to anything but this app.
import {MMKV} from '@amazon-devices/react-native-mmkv';
import type {Storage} from '../app/model';

export function deviceStorage(): Storage {
  const mmkv = new MMKV({id: 'rabbit-ears', encryptionKey: 'rabbit-ears-vega'});
  return {
    get: (key) => mmkv.getString(key),
    set: (key, value) => (value === undefined ? mmkv.delete(key) : mmkv.set(key, value)),
  };
}
