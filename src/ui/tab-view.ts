// The view a tab last showed, as Albums or Collections: kept while another tab shows, and
// forgotten when the tab is selected again, which returns it to its first.
import {createContext, useContext, useState} from 'react';

export interface TabViews {
  tab: string;
  kept: Map<string, string>;
}

export const TabViewsContext = createContext<TabViews | undefined>(undefined);

/** Without a shell around it, a view is plain state. */
export function useTabView<T extends string | undefined>(
  name: string,
  first: T,
): [T, (view: T) => void] {
  const views = useContext(TabViewsContext);
  const key = views && `${views.tab}:${name}`;
  const [view, set] = useState<T>(() => ((key && views.kept.get(key)) as T | undefined) ?? first);
  return [
    view,
    (next) => {
      if (key) {
        if (next === undefined) views.kept.delete(key);
        else views.kept.set(key, next);
      }
      set(next);
    },
  ];
}
