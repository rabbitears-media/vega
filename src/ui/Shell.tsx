// Browsing: the top bar of tabs over the tab's screen, and screens pushed
// over both. The D-pad's up from a tab's first row reaches the bar.
import React, {useEffect, useState, type ReactNode} from 'react';
import {Text, View} from 'react-native';
import {stationSeam} from '../app/lists-stations';
import {MusicPlayer} from '../app/music-player';
import {audioOutput} from '../player/audio';
import {snapshot} from '../player/capabilities';
import {PlaybackSession} from '../player/session';
import {W3cOutput, vegaEnv} from '../player/w3c';
import {BarFocus, Focusable, FocusRow, Refocus} from './focus';
import {useModel} from './model-context';
import {NavProvider, useNav} from './nav';
import {ROUTES, TABS} from './routes';
import {TogetherBanner} from './screens/account/together';
import {MusicPlayerContext} from './screens/music/context';
import {colors, gutter, type, sheet} from './theme';
import {useReady} from './ready';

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
    <Playback>
      <NavProvider
        onRootBack={() => {
          model.switchProfile();
          return true;
        }}>
        <Stack />
      </NavProvider>
    </Playback>
  );
}

/** The profile's one music player, and the device's station tuning, for every screen. */
function Playback({children}: {children: ReactNode}) {
  const model = useModel();
  const profileId = model.profile?.id;
  const [player, setPlayer] = useState<MusicPlayer>();
  useEffect(() => {
    const base = model.base;
    if (!profileId || !base) return;
    const snap = () => snapshot(vegaEnv(base));
    const p = new MusicPlayer({
      api: model.api,
      profileId,
      output: audioOutput(new W3cOutput('audio')),
      snapshot: snap,
      resolve: (path) => model.url(path),
    });
    stationSeam.begin = async (api, station) => {
      const s = new PlaybackSession(api, {stationId: station.id, snapshot: snap});
      await s.begin();
      return {stream: s.stream, onAir: s.onAir!};
    };
    setPlayer(p);
    return () => {
      stationSeam.begin = undefined;
      setPlayer(undefined);
      p.stop().catch(() => {});
    };
  }, [model, profileId]);
  return <MusicPlayerContext.Provider value={player}>{children}</MusicPlayerContext.Provider>;
}

export function Stack() {
  const nav = useNav();
  const [tab, setTab] = useState('home');
  const [onBar, setOnBar] = useState(false);
  // The banner leaving with focus hands it to the shown tab, then to the tab's screen.
  const [reclaim, setReclaim] = useState(false);
  const [refocus, setRefocus] = useState(0);
  const kinds = useLibraryKinds();
  const tabs = TABS.filter((t) => !t.library || kinds?.has(t.library));
  const top = nav.stack[nav.stack.length - 1];
  const shown = tabs.find((t) => t.key === tab) ?? tabs[0];
  useReady(!top && `tab ${shown.key}`);
  // A screen pushed from the bar leaves it; Back shows the tab with focus restored.
  useEffect(() => {
    if (top) setOnBar(false);
  }, [top]);
  if (top) {
    const Screen = ROUTES[top.name];
    return (
      <View style={styles.page}>
        {top.name === 'player' ? null : <TogetherBanner />}
        {Screen ? <Screen params={top.params ?? {}} /> : null}
      </View>
    );
  }
  const Current = shown.screen;
  return (
    <View style={styles.page}>
      {/* Above the screen, as on Apple TV, not over its top bar. */}
      <TogetherBanner onLeave={() => setReclaim(true)} />
      <Bar
        tabs={tabs}
        tab={tab}
        onTab={setTab}
        onBar={setOnBar}
        reclaim={reclaim}
        onReclaimed={() => {
          setReclaim(false);
          setRefocus((n) => n + 1);
        }}
      />
      <Refocus.Provider value={refocus}>
        <BarFocus.Provider value={onBar}>
          <Current params={{kind: TABS.find((t) => t.key === tab)?.library ?? ''}} />
        </BarFocus.Provider>
      </Refocus.Provider>
    </View>
  );
}

function Bar(p: {
  tabs: typeof TABS;
  tab: string;
  onTab: (key: string) => void;
  onBar: (on: boolean) => void;
  /** Asks focus onto the shown tab; onReclaimed once it has it. */
  reclaim: boolean;
  onReclaimed: () => void;
}) {
  const model = useModel();
  const nav = useNav();
  return (
    <FocusRow style={styles.bar}>
      {p.tabs.map((t) => (
        <Focusable
          key={t.key}
          testID={`tab-${t.key}`}
          label={t.title}
          hint={`Shows ${t.title}`}
          preferred={p.reclaim && t.key === p.tab}
          onFocus={() => {
            // Focus landing on the shown tab, as at launch, leaves its screen free to take it.
            if (t.key !== p.tab) p.onBar(true);
            else if (p.reclaim) p.onReclaimed();
            p.onTab(t.key);
          }}
          onBlur={() => p.onBar(false)}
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
    </FocusRow>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  bar: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: gutter, paddingTop: 40},
  tab: {paddingHorizontal: 24, paddingVertical: 10, borderRadius: 28, marginRight: 8},
  tabFocused: {backgroundColor: colors.focus},
  tabText: {color: colors.secondary, fontSize: type.body, fontWeight: '600'},
  tabActive: {color: colors.text},
  tabTextFocused: {color: colors.ground},
  spacer: {flex: 1},
});
