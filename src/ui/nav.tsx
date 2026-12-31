// Screens pushed over the shell, as a detail over Home; Back pops the top one.
import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import {BackHandler} from 'react-native';
import {useStable} from './focus';

export interface Route {
  name: string;
  params?: Record<string, string>;
}

interface Nav {
  stack: Route[];
  push(route: Route): void;
  pop(): void;
}

const NavContext = createContext<Nav>({stack: [], push: () => {}, pop: () => {}});

export const useNav = () => useContext(NavContext);

/** Holds the stack; Back with nothing pushed is left to onRootBack, then the system. */
export function NavProvider(p: {children: React.ReactNode; onRootBack?: () => boolean}) {
  const [stack, setStack] = useState<Route[]>([]);
  const push = useCallback((r: Route) => setStack((s) => [...s, r]), []);
  const pop = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const back = useStable(() => {
    if (stack.length) {
      pop();
      return true;
    }
    return p.onRootBack?.() ?? false;
  });
  // Added once, so every listener a screen or menu adds later hears Back first.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);
  const nav = useMemo(() => ({stack, push, pop}), [stack, push, pop]);
  return <NavContext.Provider value={nav}>{p.children}</NavContext.Provider>;
}
