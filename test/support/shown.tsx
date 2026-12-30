// A screen shown and hidden as the shell shows a tab and hides it behind another.
import {act} from '@testing-library/react-native';
import React, {useState, type ReactNode} from 'react';
import {Shown} from '../../src/ui/focus';

let set: (shown: boolean) => void = () => {};

/** Shows what it wraps until `shown(false)`. */
export function Visibility({children}: {children: ReactNode}) {
  const [on, setOn] = useState(true);
  set = setOn;
  return <Shown.Provider value={on}>{children}</Shown.Provider>;
}

/** Shows or hides what the Visibility drawn last wraps. */
export const shown = (on: boolean) => act(async () => set(on));
