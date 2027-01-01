// Screens pushed over the shell, as a detail over Home; Back pops the top one.
import React, {createContext, useCallback, useContext, useEffect, useMemo, useState} from 'react';
import {BackHandler} from 'react-native';
import {useStable} from './focus';

export interface Route {
  name: string;
  params?: Record<string, string>;
}

interface Nav {
  push(route: Route): void;
  pop(): void;
  /** Takes every pushed screen named one of names off the stack, wherever it lies. */
  drop(names: string[]): void;
}

// The actions never change, so only the shell's Stack, which reads the stack, draws again on a
// push or pop.
const NavContext = createContext<Nav>({push: () => {}, pop: () => {}, drop: () => {}});
const StackContext = createContext<Route[]>([]);

export const useNav = () => useContext(NavContext);
export const useStack = () => useContext(StackContext);

/** Holds the stack; Back with nothing pushed is left to onRootBack, then the system. */
export function NavProvider(p: {children: React.ReactNode; onRootBack?: () => boolean}) {
  const [stack, setStack] = useState<Route[]>([]);
  const push = useCallback((r: Route) => setStack((s) => [...s, r]), []);
  const pop = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const drop = useCallback(
    (names: string[]) =>
      setStack((s) =>
        s.some((r) => names.includes(r.name)) ? s.filter((r) => !names.includes(r.name)) : s,
      ),
    [],
  );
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
  const nav = useMemo(() => ({push, pop, drop}), [push, pop, drop]);
  return (
    <NavContext.Provider value={nav}>
      <StackContext.Provider value={stack}>{p.children}</StackContext.Provider>
    </NavContext.Provider>
  );
}
