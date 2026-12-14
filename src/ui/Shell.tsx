// Browsing: the top bar of tabs over the tab's screen, and screens pushed
// over both. The D-pad's up from a tab's first row reaches the bar.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Focusable} from './focus';
import {useModel} from './model-context';
import {NavProvider, useNav} from './nav';
import {ROUTES, TABS} from './routes';
import {colors, gutter, type} from './theme';

/** The library kinds the household has, as the replica holds them. */
function useLibraryKinds(): Set<string> | undefined {
  const model = useModel();
  const replica = model.session?.replica;
  const [kinds, setKinds] = useState<Set<string>>();
  useEffect(() => {
    if (!replica) return;
    const read = () =>
      replica
        .read((db) => db.all('SELECT DISTINCT kind FROM library'))
        .then((rows) => setKinds(new Set(rows.map((r) => String(r.kind)))))
        .catch(() => {});
    read();
    return replica.subscribe((g) => g === 'library' && read());
  }, [replica]);
  return kinds;
}

export function Shell() {
  const model = useModel();
  return (
    <NavProvider
      onRootBack={() => {
        model.switchProfile();
        return true;
      }}>
      <Stack />
    </NavProvider>
  );
}

function Stack() {
  const nav = useNav();
  const [tab, setTab] = useState('home');
  const kinds = useLibraryKinds();
  const tabs = TABS.filter((t) => !t.library || kinds?.has(t.library));
  const top = nav.stack[nav.stack.length - 1];
  if (top) {
    const Screen = ROUTES[top.name];
    return <View style={styles.page}>{Screen ? <Screen params={top.params ?? {}} /> : null}</View>;
  }
  const Current = (tabs.find((t) => t.key === tab) ?? tabs[0]).screen;
  return (
    <View style={styles.page}>
      <Bar tabs={tabs} tab={tab} onTab={setTab} />
      <Current params={{kind: TABS.find((t) => t.key === tab)?.library ?? ''}} />
    </View>
  );
}

function Bar(p: {tabs: typeof TABS; tab: string; onTab: (key: string) => void}) {
  const model = useModel();
  const nav = useNav();
  return (
    <View style={styles.bar}>
      {p.tabs.map((t) => (
        <Focusable
          key={t.key}
          testID={`tab-${t.key}`}
          label={t.title}
          hint={`Shows ${t.title}`}
          onFocus={() => p.onTab(t.key)}
          style={styles.tab}
          focusedStyle={styles.tabFocused}>
          {(focused) => (
            <Text
              style={[
                styles.tabText,
                t.key === p.tab && styles.tabActive,
                focused && styles.tabTextFocused,
              ]}>
              {t.title}
            </Text>
          )}
        </Focusable>
      ))}
      <View style={styles.spacer} />
      <Focusable
        label="Preferences"
        hint="Opens Preferences"
        onPress={() => nav.push({name: 'preferences'})}
        style={styles.tab}
        focusedStyle={styles.tabFocused}>
        {(focused) => (
          <Text style={[styles.tabText, focused && styles.tabTextFocused]}>
            {model.profile?.name ?? ''}
          </Text>
        )}
      </Focusable>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {flex: 1, backgroundColor: colors.ground},
  bar: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: gutter, paddingTop: 40},
  tab: {paddingHorizontal: 24, paddingVertical: 10, borderRadius: 28, marginRight: 8},
  tabFocused: {backgroundColor: colors.focus},
  tabText: {color: colors.secondary, fontSize: type.body, fontWeight: '600'},
  tabActive: {color: colors.text},
  tabTextFocused: {color: colors.ground},
  spacer: {flex: 1},
});
