// Browsing: the top bar of tabs over the tab's screen, and screens pushed
// over both, each kept hidden under the next for Back to show as it was.
// The D-pad's up from a tab's first row reaches the bar.
import React, {
  memo,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {Text, View} from 'react-native';
import {stationSeam} from '../app/lists-stations';
import {REQUEST_ROUTES, entryOf} from '../app/requests';
import {NEEDS_CONNECTION} from '../app/account';
import {MusicPlayer} from '../app/music-player';
import {audioOutput} from '../player/audio';
import {snapshot} from '../player/capabilities';
import {PlaybackSession} from '../player/session';
import {W3cOutput, vegaEnv} from '../player/w3c';
import {BarFocus, Focusable, FocusRow, Refocus, RemoteKeys, Resume, Shown} from './focus';
import {useModel, useSessionModel, useStaticModel} from './model-context';
import {NavProvider, useNav, useStack, type Route} from './nav';
import {ROUTES, TABS} from './routes';
import {TogetherBanner} from './screens/account/together';
import {MusicPlayerContext, useMusicPlayer, useMusicSelect} from './screens/music/context';
import {NowPlayingChip} from './screens/music/parts';
import {color} from '@rabbit-ears/core/data';
import {Icon} from './icon';
import {Item, ItemText, Panel, ink} from './screens/library/Menu';
import {TabViewsContext} from './tab-view';
import {colors, sheet} from './theme';
import {useReady} from './ready';

/** The library kinds the household has, as the replica holds them; the same set until they change. */
export function useLibraryKinds(): Set<string> | undefined {
  const model = useSessionModel();
  const replica = model.session?.replica;
  const [kinds, setKinds] = useState<Set<string>>();
  useEffect(() => {
    if (!replica) return;
    const read = () =>
      replica
        .read((db) => db.all('SELECT DISTINCT kind FROM library'))
        .then((rows) => {
          const next = rows.map((r) => String(r.kind));
          setKinds((k) =>
            k?.size === next.length && next.every((n) => k.has(n)) ? k : new Set(next),
          );
        })
        .catch(() => {});
    read();
    return replica.subscribe((g) => g === 'library' && read());
  }, [replica]);
  return kinds;
}

export function Shell() {
  const model = useStaticModel();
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
export function Playback({children}: {children: ReactNode}) {
  const model = useSessionModel();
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
      hold: (id) => model.session?.replica.hold(id) ?? (() => {}),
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
  // Amazon's rule: playback stops in the background. Pausing a station leaves it.
  const shown = useContext(Shown);
  useEffect(() => {
    if (shown || !player) return;
    player.pause().catch(() => {});
  }, [shown, player]);
  return <MusicPlayerContext.Provider value={player}>{children}</MusicPlayerContext.Provider>;
}

export function Stack() {
  const stack = useStack();
  const [tab, setTab] = useState('home');
  const onBar = useRef(false);
  // The banner leaving with focus hands it to the shown tab, then to the tab's screen.
  const [reclaim, setReclaim] = useState(false);
  // Bumped per tab to send focus back into it: the banner leaving, or Back uncovering it.
  const [refocus, setRefocus] = useState<Record<string, number>>({});
  // Each tab's chosen view, kept for it to come back to; selecting the tab shown forgets it.
  const kept = useRef(new Map<string, string>());
  // A tab's screen is built on its first showing and kept for the session, hidden while another
  // shows or a screen is pushed over it; selecting the shown tab builds it again.
  const [built, setBuilt] = useState<string[]>([]);
  const [roots, setRoots] = useState<Record<string, number>>({});
  const kinds = useLibraryKinds();
  const tabs = TABS.filter((t) => !t.library || kinds?.has(t.library));
  const top = stack[stack.length - 1];
  const shown = tabs.find((t) => t.key === tab) ?? tabs[0];
  const bump = (key: string) => setRefocus((r) => ({...r, [key]: (r[key] ?? 0) + 1}));
  useReady(!top && `tab ${shown.key}`);
  useEffect(() => {
    setBuilt((b) => (b.includes(shown.key) ? b : [...b, shown.key]));
  }, [shown.key]);
  // A screen pushed from the bar leaves it; Back shows the tab with focus restored.
  const covered = useRef(false);
  useEffect(() => {
    if (top) onBar.current = false;
    else if (covered.current) bump(shown.key);
    covered.current = !!top;
  }, [top, shown.key]);
  const music = useMusicPlayer();
  return (
    <View style={styles.page}>
      <RequestsGate />
      {/* The video player hears its own keys. */}
      <RemoteKeys rest={top?.name === 'player' ? undefined : (key) => musicKey(music, key)} />
      {top?.name === 'player' ? null : (
        // Above the screen, as on Apple TV, not over its top bar.
        <TogetherBanner onLeave={top ? undefined : () => setReclaim(true)} />
      )}
      {top && top.name !== 'player' && top.name !== 'now-playing' ? <MiniPlayer /> : null}
      <View style={[styles.page, top && styles.gone]}>
        <Bar
          tabs={tabs}
          tab={tab}
          onTab={setTab}
          onReselect={(key) => {
            for (const k of [...kept.current.keys()])
              if (k.startsWith(`${key}:`)) kept.current.delete(k);
            setRoots((r) => ({...r, [key]: (r[key] ?? 0) + 1}));
          }}
          onBar={(on) => (onBar.current = on)}
          reclaim={reclaim}
          onReclaimed={() => {
            setReclaim(false);
            bump(shown.key);
          }}
        />
        <BarFocus.Provider value={onBar}>
          {tabs
            .filter((t) => t === shown || built.includes(t.key))
            .map((t) => (
              <TabPage
                key={`${t.key}:${roots[t.key] ?? 0}`}
                tab={t}
                kept={kept.current}
                shown={!top && t === shown}
                hidden={t !== shown}
                refocus={refocus[t.key] ?? 0}
              />
            ))}
        </BarFocus.Provider>
      </View>
      {stack.map((route, i) => {
        const under = i < stack.length - 1;
        // The player and Now playing pop the stack as their playback ends, or the player's is
        // hidden, which under another screen would pop that one: covered, each goes, and Back
        // mounts it afresh.
        if (under && (route.name === 'player' || route.name === 'now-playing')) return null;
        return (
          <Page
            key={`${i + 1}:${route.name}:${route.params?.id ?? ''}`}
            route={route}
            covered={under}
          />
        );
      })}
    </View>
  );
}

/** Takes Requests' screens off the stack once Me says requests are off. */
function RequestsGate() {
  const on = useModel().me?.requests === true;
  const nav = useNav();
  useEffect(() => {
    if (!on) nav.drop(REQUEST_ROUTES);
  }, [on, nav]);
  return null;
}

/**
 * A media key no control took goes to the music while it has a song, as on the other TV
 * clients; a station takes none.
 */
function musicKey(player: MusicPlayer | undefined, key: string) {
  if (!player?.state.song || player.state.station) return;
  if (key === 'playpause') player.toggle();
  else if (key === 'skip_forward' || key === 'forward') player.next();
  else if (key === 'skip_backward' || key === 'rewind') player.previous();
}

/**
 * A tab's screen, kept while hidden; only the shown one takes the remote's keys, and is shown
 * while what holds the shell is. Sent focus again, as a Page is, to the control last focused.
 * Drawn again only when its own props or Shown change.
 */
const TabPage = memo(function TabPage(p: {
  tab: (typeof TABS)[number];
  kept: Map<string, string>;
  shown: boolean;
  hidden: boolean;
  refocus: number;
}) {
  const Current = p.tab.screen;
  const views = useMemo(() => ({tab: p.tab.key, kept: p.kept}), [p.tab.key, p.kept]);
  const outer = useContext(Shown);
  const resume = useRef<unknown>(undefined);
  return (
    <View style={[styles.page, p.hidden && styles.gone]}>
      <Shown.Provider value={outer && p.shown}>
        <Refocus.Provider value={p.refocus}>
          <Resume.Provider value={resume}>
            <TabViewsContext.Provider value={views}>
              <Current params={{kind: p.tab.library ?? ''}} />
            </TabViewsContext.Provider>
          </Resume.Provider>
        </Refocus.Provider>
      </Shown.Provider>
    </View>
  );
});

/**
 * A pushed screen, kept while another is pushed over it: hidden and not shown, as a tab behind
 * another is, and sent focus again, to the control last focused, as Back uncovers it. Drawn again
 * only when its own props or Shown change.
 */
const Page = memo(function Page(p: {route: Route; covered: boolean}) {
  const Screen = ROUTES[p.route.name];
  const outer = useContext(Shown);
  const [refocus, uncovered] = useReducer((n: number) => n + 1, 0);
  const was = useRef(p.covered);
  const resume = useRef<unknown>(undefined);
  useEffect(() => {
    if (was.current && !p.covered) uncovered();
    was.current = p.covered;
  }, [p.covered]);
  return (
    <View style={[styles.page, p.covered && styles.gone]}>
      <Shown.Provider value={outer && !p.covered}>
        <Refocus.Provider value={refocus}>
          <Resume.Provider value={resume}>
            <Screen params={p.route.params ?? {}} />
          </Resume.Provider>
        </Refocus.Provider>
      </Shown.Provider>
    </View>
  );
});

/** What the Bar's chip is on a tab: in a row of its own above a pushed screen, so the screen never lies under it. */
function MiniPlayer() {
  const shown = useMusicSelect((s) => !!s.song || !!s.alert);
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
  // Back closing the menu sends focus back to the avatar, as from the library's menus.
  const [closed, setClosed] = useState(false);
  // Whether the server answers as the menu opens; Requests waits on it.
  const [online, setOnline] = useState(model.health !== undefined);
  useEffect(() => {
    if (!open || !model.me?.requests) return;
    model.readHealth().then(
      () => setOnline(true),
      () => setOnline(false),
    );
  }, [open, model]);
  const requests = entryOf(model.me, model.health, online);
  const entries: {title: string; danger?: boolean; disabled?: boolean; run: () => void}[] = [
    {title: 'Switch profile', run: () => model.switchProfile()},
    {title: 'Settings', run: () => nav.push({name: 'preferences'})},
    ...(requests === 'hidden'
      ? []
      : [
          {
            title: 'Requests',
            disabled: requests === 'offline',
            run: () => nav.push({name: 'requests'}),
          },
        ]),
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
        <Panel
          end
          testID="profile-menu"
          onClose={() => {
            setOpen(false);
            setClosed(true);
          }}>
          {entries.map((e, i) => (
            <Item
              key={e.title}
              preferred={i === 0}
              label={e.title}
              hint={e.disabled ? `${e.title}, ${NEEDS_CONNECTION}` : e.title}
              disabled={e.disabled}
              onPress={() => {
                setOpen(false);
                e.run();
              }}>
              {(focused) =>
                e.disabled ? (
                  <View style={styles.entry}>
                    <ItemText color={ink(focused, colors.dim)}>{e.title}</ItemText>
                    <ItemText color={ink(focused, colors.dim)}>{NEEDS_CONNECTION}</ItemText>
                  </View>
                ) : (
                  <ItemText color={ink(focused, e.danger ? colors.error : colors.text)}>
                    {e.title}
                  </ItemText>
                )
              }
            </Item>
          ))}
        </Panel>
      ) : null}
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  gone: {display: 'none'},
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
  entry: {flex: 1},
  avatar: {width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center'},
  avatarFocused: {transform: [{scale: 1.14}]},
  initial: {color: colors.text, fontSize: 28, fontWeight: '700'},
});
