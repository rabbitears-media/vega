// The account's own screens: the active profile's preferences, this device's
// own settings, the household as the kept Me names it, Troubleshooting, the
// changelog and moving the device between households.
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {day, type Entry} from '@rabbit-ears/core/changelog';
import {ID, id} from '../sync/db';
import {lastSyncKey} from '../sync/engine';
import {CHANGES_QUEUED} from '../sync/queue';
import {ReplicaEmpty} from '../sync/replica';
import type {SyncSession} from '../sync/session';
import {API_VERSION} from '../sync/version';
import {KINDS, readSettings, type RowSetting} from './home';
export {rowLabel} from './home';

type HomeRowSetting = Schemas['HomeRowSetting'];
import type {Profile, Storage} from './model';

export type SkipSeconds = Schemas['SkipSeconds'];
export type SkipMode = Schemas['SkipMode'];
export type Preferences = Schemas['ProfilePreferences'];

export const SKIPS: SkipSeconds[] = [10, 20, 30, 60];
const SKIP_MODES: SkipMode[] = ['button', 'auto', 'off'];

/** A skip step as kept; absent, or one a newer server adds, is 10, the default. */
const skipSeconds = (v: unknown): SkipSeconds => SKIPS.find((s) => s === Number(v)) ?? 10;

/** A skip mode as kept; absent, or one a newer server adds, is button, the default. */
const skipMode = (v: unknown): SkipMode => SKIP_MODES.find((m) => m === v) ?? 'button';

/** What Preferences shows of the active profile. */
export interface ProfileSettings {
  kind: Profile['kind'];
  color?: string;
  useGravatar: boolean;
  hideKidsContent: boolean;
  autoplay: boolean;
  skipForward: SkipSeconds;
  skipBack: SkipSeconds;
  /** What the player does in an intro, and in the credits. */
  introSkip: SkipMode;
  creditsSkip: SkipMode;
  audioLanguage?: string;
  subtitleLanguage?: string;
  /** Every row after Continue watching, in the profile's order. */
  homeRows: HomeRowSetting[];
}

/** What Preferences reads and writes: the model's own members, so the real model fits. */
export interface PrefsHost {
  api: Api;
  session?: SyncSession;
  profile?: Profile;
  me?: Schemas['Me'];
  /** Tells the model's listeners that the profile it keeps changed. */
  changed?: () => void;
}

/** profile's settings as the replica holds them, else as the kept Me did, before the first snapshot. */
export async function readProfile(host: PrefsHost, profile: Profile): Promise<ProfileSettings> {
  const replica = host.session?.replica;
  const kept = (host.me?.profiles.find((p) => p.id === profile.id) ?? profile) as Profile;
  const fromMe = (): ProfileSettings => ({
    kind: kept.kind,
    color: kept.color,
    useGravatar: kept.useGravatar !== false,
    hideKidsContent: kept.hideKidsContent === true,
    autoplay: kept.autoplay !== false,
    skipForward: skipSeconds(kept.skipForwardSeconds),
    skipBack: skipSeconds(kept.skipBackSeconds),
    introSkip: skipMode(kept.introSkip),
    creditsSkip: skipMode(kept.creditsSkip),
    audioLanguage: kept.audioLanguage,
    subtitleLanguage: kept.subtitleLanguage,
    homeRows: homeRowsOf(kept.homeRows ?? []),
  });
  if (!replica) return fromMe();
  try {
    const rows = await replica.read((db) =>
      db.all(
        'SELECT kind, color, no_gravatar, hide_kids_content, no_autoplay, skip_forward_seconds, skip_back_seconds, ' +
          `intro_skip, credits_skip, audio_language, subtitle_language FROM account WHERE id = ${ID}`,
        [profile.id],
      ),
    );
    if (!rows.length) return fromMe();
    const r = rows[0];
    return {
      kind: r.kind as Profile['kind'],
      color: r.color ? String(r.color) : undefined,
      useGravatar: Number(r.no_gravatar) !== 1,
      hideKidsContent: Number(r.hide_kids_content) === 1,
      autoplay: Number(r.no_autoplay) !== 1,
      skipForward: skipSeconds(r.skip_forward_seconds),
      skipBack: skipSeconds(r.skip_back_seconds),
      // Null in a replica of a server before 0.60.0.
      introSkip: skipMode(r.intro_skip),
      creditsSkip: skipMode(r.credits_skip),
      audioLanguage: r.audio_language ? String(r.audio_language) : undefined,
      subtitleLanguage: r.subtitle_language ? String(r.subtitle_language) : undefined,
      homeRows: homeRowsOf(await readSettings(replica, profile.id)),
    };
  } catch (e) {
    if (e instanceof ReplicaEmpty) return fromMe();
    throw e;
  }
}

/** Continue watching is always first and is no setting; a kind a newer server adds is not shown. */
const homeRowsOf = (rows: RowSetting[]): HomeRowSetting[] =>
  rows.filter((r): r is HomeRowSetting => r.kind !== 'continue_watching' && KINDS.includes(r.kind));

/**
 * Sets profile's preferences as patch says: in the replica at once and queued
 * for the server, or, before the first snapshot, at the server alone. Where
 * the model keeps the profile, it takes the change too.
 */
export async function savePreferences(
  host: PrefsHost,
  profile: Profile,
  patch: Preferences,
): Promise<void> {
  const session = host.session;
  const call = (api: Api) =>
    ok(
      api.PUT('/profiles/{profileId}/preferences', {
        params: {path: {profileId: profile.id}},
        body: patch,
      }),
    );
  if (!session || session.replica.isEmpty) await call(host.api);
  else {
    const touched: Schemas['SyncTouched'][] = [{table: 'account', key: [profile.id]}];
    for (const row of patch.homeRows ?? [])
      touched.push({table: 'home_row', key: [profile.id, row.kind]});
    await session.queue.act(
      'setProfilePreferences',
      profile.id,
      touched,
      (api) => call(api),
      async (db) => {
        const set = COLUMNS.flatMap(([key, column, value]) =>
          patch[key] === undefined ? [] : [[`${column} = ?`, value(patch[key])] as const],
        );
        if (set.length)
          await db.run(`UPDATE account SET ${set.map(([c]) => c).join(', ')} WHERE id = ${ID}`, [
            ...set.map(([, v]) => v),
            id(profile.id),
          ]);
        if (!patch.homeRows) return;
        await db.run(`DELETE FROM home_row WHERE account_id = ${ID}`, [profile.id]);
        await db.runEach(
          `INSERT INTO home_row(account_id, kind, position, enabled) VALUES (${ID}, ?, ?, ?)`,
          patch.homeRows.map((r, i) => [profile.id, r.kind, i, Number(r.enabled)]),
        );
      },
    );
  }
  for (const p of [profile, host.me?.profiles.find((m) => m.id === profile.id)])
    if (p) Object.assign(p, patch);
  host.changed?.();
}

/** The replica's column each scalar preference lands in, with its stored form. */
const COLUMNS: [keyof Preferences, string, (v: unknown) => string | number | null][] = [
  ['color', 'color', String],
  ['useGravatar', 'no_gravatar', (v) => Number(!v)],
  ['hideKidsContent', 'hide_kids_content', Number],
  ['autoplay', 'no_autoplay', (v) => Number(!v)],
  ['skipForwardSeconds', 'skip_forward_seconds', Number],
  ['skipBackSeconds', 'skip_back_seconds', Number],
  ['introSkip', 'intro_skip', String],
  ['creditsSkip', 'credits_skip', String],
  ['audioLanguage', 'audio_language', (v) => String(v) || null],
  ['subtitleLanguage', 'subtitle_language', (v) => String(v) || null],
];

/** rows with the one at index flipped or moved a place; the same rows when it can't move. */
export function changeHomeRows(
  rows: HomeRowSetting[],
  index: number,
  change: 'toggle' | 'up' | 'down',
): HomeRowSetting[] {
  const out = rows.map((r) => ({...r}));
  if (change === 'toggle') out[index].enabled = !out[index].enabled;
  else {
    const to = index + (change === 'up' ? -1 : 1);
    if (to < 0 || to >= out.length) return rows;
    [out[index], out[to]] = [out[to], out[index]];
  }
  return out;
}

/** The languages the library has, listed for a picker; none when the server can't be asked. */
export async function trackLanguages(api: Api): Promise<Schemas['TrackLanguages'] | undefined> {
  try {
    return await ok(api.GET('/track-languages'));
  } catch {
    return undefined;
  }
}

/** A picker's codes: those listed, with the profile's own kept even where the library has none, sorted. */
export function languageChoices(listed: string[] | undefined, current?: string): string[] {
  const codes = new Set(listed ?? []);
  if (current && ![...codes].some((c) => c.toLowerCase() === current.toLowerCase()))
    codes.add(current);
  return [...codes].sort();
}

/** Settings' sections: a kid has Account alone of its group; Household shows only where there is one. */
export type Section =
  | 'browsing'
  | 'playback'
  | 'account'
  | 'household'
  | 'device'
  | 'credits'
  | 'troubleshooting'
  | 'whats-new';

export const SECTIONS: Record<Section, {title: string}> = {
  browsing: {title: 'Browsing'},
  playback: {title: 'Playback'},
  account: {title: 'Account'},
  household: {title: 'Household'},
  device: {title: 'This TV'},
  credits: {title: 'Credits'},
  troubleshooting: {title: 'Troubleshooting'},
  'whats-new': {title: 'What’s new'},
};

/** The sections in the groups Settings sets apart, each group alphabetical. */
export function groups(kid: boolean, household: boolean): Section[][] {
  return [
    ['browsing', 'playback'],
    kid ? ['account'] : household ? ['account', 'household', 'device'] : ['account', 'device'],
    ['credits', 'troubleshooting', 'whats-new'],
  ];
}

/**
 * Which of Account's avatar controls show: the Gravatar switch for an adult while the server
 * offers Gravatar, and the monogram's colors whenever no Gravatar picture stands in for it.
 */
export function avatarControls(
  gravatar: boolean,
  kind: Profile['kind'],
  useGravatar: boolean,
): {gravatar: boolean; colors: boolean} {
  const offered = gravatar && kind === 'adult';
  return {gravatar: offered, colors: !(offered && useGravatar)};
}

export interface HouseholdPage {
  name: string;
  /** The household's own adults, an invited one too while Me lists it; not one only visiting. */
  adults: Profile[];
  kids: Profile[];
}

/**
 * The household as the kept Me names it, for an adult. Me lists the device
 * household's profiles; an adult who only visits it, and a profile revoked,
 * are left out. Nothing here reads another household.
 */
export function householdPage(
  me: Schemas['Me'] | undefined,
  active?: Profile,
): HouseholdPage | undefined {
  if (
    !me?.household ||
    (active ?? me.profiles.find((p) => p.id === me.activeProfileId))?.kind !== 'adult'
  )
    return undefined;
  const members = me.profiles.filter((p) => !p.revokedAt);
  return {
    name: me.household.name,
    adults: members.filter((p) => p.kind === 'adult' && p.present !== true),
    kids: members.filter((p) => p.kind === 'kid'),
  };
}

interface Memory {
  remember?: boolean;
  skipPin?: boolean;
  lastProfile?: string;
}

const MEMORIES = 'profile-memories';
/** Where one memory for the whole device was kept, before each adult kept their own; read by nothing. */
const DEVICE_WIDE = ['remember', 'skip-pin', 'last-profile'];

/**
 * The signed-in adult's own settings on this device, kept across launches
 * and sign-outs, one memory per scope; without a scope, signed out, the
 * defaults and nothing kept.
 */
export class ProfileMemory {
  /** scope: the server's origin and the signed-in account's id. */
  constructor(private storage: Storage, private scope?: string) {}

  /** Opens as the last profile used, without Who's watching. */
  get remember(): boolean {
    return !!this.memory.remember;
  }
  set remember(on: boolean) {
    this.keep(on ? {remember: true} : {remember: false, skipPin: false});
  }

  /** Does not ask that profile's PIN when the app opens. */
  get skipPin(): boolean {
    return !!this.memory.skipPin;
  }
  set skipPin(on: boolean) {
    this.keep({skipPin: on});
  }

  get lastProfile(): string | undefined {
    return this.memory.lastProfile;
  }
  set lastProfile(profileId: string | undefined) {
    this.keep({lastProfile: profileId});
  }

  /** Forgets everything this device holds, for every adult. */
  forget() {
    for (const key of [MEMORIES, ...DEVICE_WIDE]) this.storage.set(key);
  }

  private get all(): Record<string, Memory> {
    return JSON.parse(this.storage.get(MEMORIES) ?? '{}');
  }

  private get memory(): Memory {
    return (this.scope && this.all[this.scope]) || {};
  }

  private keep(change: Memory) {
    if (!this.scope) return;
    const all = this.all;
    all[this.scope] = {...all[this.scope], ...change};
    this.storage.set(MEMORIES, JSON.stringify(all));
  }

  /** The last profile used, when remembering and it is still in the household. */
  remembered(profiles: Profile[]): Profile | undefined {
    return this.remember ? profiles.find((x) => x.id === this.lastProfile) : undefined;
  }

  /**
   * The profile a launch continues as: the remembered one, with a PIN only
   * when its PIN is skipped. Else Who's watching shows.
   */
  resume(profiles: Profile[]): Profile | undefined {
    const p = this.remembered(profiles);
    return p && (!p.hasPin || this.skipPin) ? p : undefined;
  }
}

// Troubleshooting

export interface Detail {
  label: string;
  value: string;
}

export interface TroubleshootingDetails {
  rows: Detail[];
  /** The last errors this device reported, newest first. */
  errors: string[];
  /** The server answered as the page loaded. */
  online: boolean;
  /** Changes queued here that the server has yet to take. */
  pending: number;
}

export interface TroubleshootingHost extends PrefsHost {
  base?: string;
  /** The version the server at base last gave, shown while it is out of reach. */
  serverVersion?: string;
  readHealth(): Promise<Schemas['Health']>;
  recent: Schemas['ClientError'][];
  osVersion: string;
}

/** The page's details as they stand; a server that doesn't answer leaves it offline. */
export async function troubleshooting(host: TroubleshootingHost): Promise<TroubleshootingDetails> {
  const session = host.session;
  let health: Schemas['Health'] | undefined;
  try {
    health = await host.readHealth();
  } catch {
    // Offline: the rows say what this device holds.
  }
  const replica = session?.replica;
  let pending = 0;
  let version: string | undefined;
  if (replica && !replica.isEmpty) {
    const rows = await replica
      .read(async (db) => [
        await db.all(CHANGES_QUEUED),
        await db.all('SELECT version FROM sync_state'),
      ])
      .catch(() => undefined);
    pending = Number(rows?.[0][0]?.n ?? 0);
    version = rows?.[1][0] ? String(rows[1][0].version) : undefined;
  }
  const me = host.me;
  const engine = session?.engine;
  const ranges = engine?.ranges;
  const state = engine?.unsupported ? 'Needs update' : health ? 'Synced' : 'Offline';
  const span = (low: number, high: number) => (low === high ? `${low}` : `${low}–${high}`);
  const rows: [string, string | undefined][] = [
    ['Server', host.base],
    ['Server version', health?.version ?? host.serverVersion ?? 'Unknown'],
    ['Built for API', API_VERSION],
    [
      'Sync schema',
      ranges ? `This app 1 · server ${span(ranges.schemaMin, ranges.schemaMax)}` : 'This app 1',
    ],
    ['Last sync', `${await lastSync(host)} · ${state}`],
    ['Library replica', `Version ${version ?? 'none'}`],
    ['Device', me?.device && `${me.device.name} · ${me.device.id}`],
    ['Household', me?.household?.name],
    ['Profile', host.profile?.name],
    ['Offline changes', String(pending)],
  ];
  return {
    rows: rows.flatMap(([label, value]) => (value ? [{label, value}] : [])),
    errors: host.recent.map((e) => `${e.at} ${e.context}: ${e.message}`),
    online: health !== undefined,
    pending,
  };
}

/** When this device last caught up with the server; Unknown for a replica whose time was not kept. */
async function lastSync({base, session}: TroubleshootingHost): Promise<string> {
  const at = base && (await session?.replica.kept(lastSyncKey(base)));
  if (at) return new Date(Number(at)).toLocaleString();
  return session && !session.replica.isEmpty ? 'Unknown' : 'Never';
}

/** The page as plain text, as Send to server log sends it, cut to the 4000 characters the server keeps. */
export function report(details: TroubleshootingDetails): string {
  const lines = [
    'Rabbit Ears troubleshooting',
    ...details.rows.map((r) => `${r.label}: ${r.value}`),
    ...(details.errors.length ? ['', 'Recent errors', ...details.errors] : []),
  ];
  return lines.join('\n').slice(0, 4000);
}

/** Sends the details to the server's Logs as one entry; throws the server's refusal in its words. */
export async function sendTroubleshooting(
  api: Api,
  details: TroubleshootingDetails,
  appVersion: string,
  osVersion: string,
  at = new Date(),
): Promise<void> {
  await ok(
    api.POST('/client-errors', {
      body: {
        appVersion,
        osVersion,
        entries: [
          {
            at: at.toISOString(),
            message: 'Troubleshooting details',
            context: 'troubleshooting',
            detail: report(details),
            level: 'troubleshooting',
          },
        ],
      },
    }),
  );
}

/** What Troubleshooting removes from this device, each confirmed first. Unsent changes are dropped, never waited on. */
export type LocalClear = 'cache' | 'reset';

export const CLEARS: Record<
  LocalClear,
  {title: string; button: string; question: string; body: string; callout?: string}
> = {
  cache: {
    title: 'Clear cached data',
    button: 'Clear',
    question: 'Clear cached data?',
    body:
      'This removes the library kept on this Fire TV and loads it again from your server, ' +
      'which can take a few minutes. You stay signed in, and your preferences stay.',
  },
  reset: {
    title: 'Reset',
    button: 'Reset',
    question: 'Reset this Fire TV?',
    body:
      'This removes everything Rabbit Ears keeps on this Fire TV, preferences included, ' +
      'and signs out.',
    callout: 'Nuke everything; the factory reset button.',
  },
};

export const NEEDS_CONNECTION = 'Needs a connection to your server';

/** The question's body, naming the changes not yet on the server as lost. */
export function clearBody(clear: LocalClear, pending: number): string {
  const body = CLEARS[clear].body;
  if (pending < 1) return body;
  const changes =
    pending === 1 ? '1 change made here hasn’t' : `${pending} changes made here haven’t`;
  return `${body} ${changes} reached your server and will be lost.`;
}

/** What the row would remove; offline, only Reset can go ahead, as Clear loads everything again. */
export const clearDetail = (clear: LocalClear, online: boolean): string =>
  clear === 'cache' && !online
    ? NEEDS_CONNECTION
    : clear === 'cache'
    ? 'The library kept on this Fire TV'
    : 'Everything kept on this Fire TV, preferences included';

// Households

/** What the changelog file holds as entries are read: newest first, each day once with a change. */
export function changelog(entries: Entry[]): {date: string; changes: string[]}[] {
  return entries
    .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.changes.some((c) => c))
    .map((e) => ({date: day(e.date), changes: e.changes.filter((c) => c)}));
}

/**
 * Puts this device in choice, one of the households a password sign-in listed,
 * the adult's own first, which the device starts in. Resolves to the new Me, or
 * to nothing when the choice is where the device already is. What is unsent
 * belongs to the household the device is leaving, so a queue that cannot reach
 * the server keeps the choice showing.
 */
export async function moveDevice(
  o: {
    api: Api;
    households: Schemas['HouseholdChoice'][];
    session?: SyncSession;
  },
  choice: Schemas['HouseholdChoice'],
): Promise<Schemas['Me'] | undefined> {
  if (choice.id === o.households[0]?.id) return undefined;
  const session = o.session;
  if (session && !session.replica.isEmpty && (await session.queue.flush()).kind !== 'done')
    throw new Error('Changes made here haven’t reached the server yet. Try again once it’s back.');
  await ok(o.api.PUT('/me/household', {body: {householdId: choice.id}}));
  const me = await ok(o.api.GET('/me'));
  // The new household's snapshot replaces the old one's.
  session?.engine.reset().catch(() => {});
  return me;
}
