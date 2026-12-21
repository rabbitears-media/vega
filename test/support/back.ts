// Back as the platform sends it: to the latest listener first, until one takes it.
import {BackHandler} from 'react-native';

type Listener = () => boolean | null | undefined;
const listeners: Listener[] = [];

/** Routes BackHandler's listeners here for each test of the file. */
export function trapBack() {
  beforeEach(() => {
    listeners.length = 0;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, h: Listener) => {
      listeners.push(h);
      return {remove: () => listeners.splice(listeners.indexOf(h), 1)};
    });
  });
}

export function pressBack() {
  for (const h of [...listeners].reverse()) if (h()) return;
}
