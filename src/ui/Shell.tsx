// Browsing: the top bar of tabs over the tab's screen, and screens pushed
// over both. The D-pad's up from a tab's first row reaches the bar.
import React, {useEffect, useRef, useState, type ReactNode} from 'react';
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
import {MusicPlayerContext, useMusicSelect} from './screens/music/context';
import {NowPlayingChip} from './screens/music/parts';
import {color} from '@rabbit-ears/core/data';
import {Icon} from './icon';
import {Item, ItemText, Panel, ink} from './screens/library/Menu';
import {TabViewsContext} from './tab-view';
import {colors, sheet} from './theme';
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
      base,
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
  // Each tab's chosen view, kept for it to come back to; selecting the tab shown forgets it.
  const kept = useRef(new Map<string, string>());
  const [roots, setRoots] = useState(0);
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
        {top.name === 'player' || top.name === 'now-playing' ? null : <MiniPlayer />}
        {Screen ? <Screen params={top.params ?? {}} /> : null}
      </View>
    );
  }
  const Current = shown.screen;
  const views = {tab: shown.key, kept: kept.current};
  return (
    <View style={styles.page}>
      {/* Above the screen, as on Apple TV, not over its top bar. */}
      <TogetherBanner onLeave={() => setReclaim(true)} />
      <Bar
        tabs={tabs}
        tab={tab}
        onTab={setTab}
        onReselect={(key) => {
          for (const k of [...kept.current.keys()])
            if (k.startsWith(`${key}:`)) kept.current.delete(k);
          setRoots((n) => n + 1);
        }}
        onBar={setOnBar}
        reclaim={reclaim}
        onReclaimed={() => {
          setReclaim(false);
          setRefocus((n) => n + 1);
        }}
      />
      <Refocus.Provider value={refocus}>
        <BarFocus.Provider value={onBar}>
          <TabViewsContext.Provider value={views}>
            <Current
              key={`${shown.key}:${roots}`}
              params={{kind: TABS.find((t) => t.key === tab)?.library ?? ''}}
            />
          </TabViewsContext.Provider>
        </BarFocus.Provider>
      </Refocus.Provider>
    </View>
  );
}

/** What the Bar's chip is on a tab: in a row of its own above a pushed screen, so the screen never lies under it. */
function MiniPlayer() {
  const shown = useMusicSelect((s) => (!!s.song && s.active) || !!s.alert);
  return shown ? (
    <View style={styles.mini}>
      <NowPlayingChip />
    </View>
  ) : null;
}

function Bar(p: {
  tabs: typeof TABS;
  tab: string;
  onTab: (key: string) => void;
  /** The tab shown was selected again. */
  onReselect: (key: string) => void;
  onBar: (on: boolean) => void;
  /** Asks focus onto the shown tab; onReclaimed once it has it. */
  reclaim: boolean;
  onReclaimed: () => void;
}) {
  const model = useModel();
  const profile = model.profile;
  return (
    <FocusRow style={styles.bar}>
      {/* On every tab, as on Android TV, so Left from the first tab reaches it. */}
      <View style={[styles.spacer, styles.start]}>
        <NowPlayingChip />
      </View>
      <View style={styles.pill}>
        {p.tabs.map((t) => (
          <Focusable
            key={t.key}
            testID={`tab-${t.key}`}
            label={t.title}
            hint={`Shows ${t.title}`}
            preferred={p.reclaim && t.key === p.tab}
            onPress={() => p.onReselect(t.key)}
            onFocus={() => {
              // Focus landing on the shown tab, as at launch, leaves its screen free to take it.
              if (t.key !== p.tab) p.onBar(true);
              else if (p.reclaim) p.onReclaimed();
              p.onTab(t.key);
            }}
            onBlur={() => p.onBar(false)}
            style={[styles.tab, t.key === p.tab && styles.tabCurrent]}
            focusedStyle={styles.tabFocused}>
            {(focused) => {
              const tint = focused ? colors.ground : t.key === p.tab ? colors.text : colors.tabText;
              return (
                <>
                  {t.key === 'search' ? <Icon name="search" size={28} color={tint} /> : null}
                  <Text style={[styles.tabText, {color: tint}]}>{t.title}</Text>
                </>
              );
            }}
          </Focusable>
        ))}
      </View>
      <View style={[styles.spacer, styles.end]}>{profile ? <ProfileMenu /> : null}</View>
    </FocusRow>
  );
}

/** The avatar and the menu it opens under it, as on Android TV and Apple TV; Back closes it. */
function ProfileMenu() {
  const model = useModel();
  const nav = useNav();
  const profile = model.profile!;
  const [open, setOpen] = useState(false);
  // Focus goes back to the avatar as the menu closes, as from the library's menus.
  const [closed, setClosed] = useState(false);
  const close = (then?: () => void) => {
    setOpen(false);
    setClosed(true);
    then?.();
  };
  const entries = [
    {title: 'Switch profile', run: () => model.switchProfile()},
    {title: 'Preferences', run: () => nav.push({name: 'preferences'})},
    {title: 'Sign out', danger: true, run: () => model.signOut()},
  ];
  return (
    <View>
      <Focusable
        label={`Profile: ${profile.name}`}
        hint="Opens the profile menu"
        preferred={closed}
        onPress={() => {
          setClosed(false);
          setOpen(!open);
        }}
        style={[styles.avatar, {backgroundColor: profile.color ?? color(profile.id)}]}
        focusedStyle={styles.avatarFocused}>
        {() => <Text style={styles.initial}>{profile.name.slice(0, 1).toUpperCase()}</Text>}
      </Focusable>
      {open ? (
        <Panel end testID="profile-menu" onClose={() => close()}>
          {entries.map((e, i) => (
            <Item
              key={e.title}
              preferred={i === 0}
              label={e.title}
              hint={e.title}
              onPress={() => close(e.run)}>
              {(focused) => (
                <ItemText color={ink(focused, e.danger ? colors.error : colors.text)}>
                  {e.title}
                </ItemText>
              )}
            </Item>
          ))}
        </Panel>
      ) : null}
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  // Over the screen below, which the profile menu hangs onto.
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 80,
    paddingTop: 70,
    zIndex: 10,
  },
  mini: {alignItems: 'flex-start', paddingHorizontal: 80, paddingTop: 70},
  pill: {flexDirection: 'row', backgroundColor: colors.bar, borderRadius: 68, padding: 6, gap: 4},
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 56,
    paddingHorizontal: 26,
    borderRadius: 28,
  },
  tabCurrent: {backgroundColor: colors.tabCurrent},
  tabFocused: {backgroundColor: colors.focus, transform: [{scale: 1.08}]},
  tabText: {fontSize: 24, fontWeight: '600'},
  spacer: {flex: 1},
  start: {alignItems: 'flex-start'},
  end: {alignItems: 'flex-end'},
  avatar: {width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center'},
  avatarFocused: {transform: [{scale: 1.14}]},
  initial: {color: colors.text, fontSize: 28, fontWeight: '700'},
});
