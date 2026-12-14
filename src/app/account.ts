// The account's own screens: the active profile's preferences, this device's
// own settings, the household as the kept Me names it, Troubleshooting, the
// changelog and moving the device between households.
import {CONTINUE_WATCHING, NEXT_UP} from '@rabbit-ears/core/copy';
import {ok, type Api, type Schemas} from '@rabbit-ears/core';
import {day, type Entry} from '@rabbit-ears/core/changelog';
import {ID, id} from '../sync/db';
import {CHANGES_QUEUED} from '../sync/queue';
import {ReplicaEmpty} from '../sync/replica';
import type {SyncSession} from '../sync/session';
import {API_VERSION} from '../sync/version';
import {readSettings, type RowSetting} from './home';

type HomeRowSetting = Schemas['HomeRowSetting'];
import type {Profile, Storage} from './model';

type Kind = RowSetting['kind'];
export type SkipSeconds = Schemas['SkipSeconds'];
export type Preferences = Schemas['ProfilePreferences'];

export const SKIPS: SkipSeconds[] = [10, 20, 30, 60];

export const rowLabel = (kind: Kind): string =>
  ({
    continue_watching: CONTINUE_WATCHING,
    next_up: NEXT_UP,
    on_now: 'On now',
    occasion: 'Occasions',
    recently_added: 'Recently added',
    new_videos: 'New from your channels',
  }[kind]);

/** What Preferences shows of the active profile. */
export interface ProfileSettings {
  kind: Profile['kind'];
  hideKidsContent: boolean;
  autoplay: boolean;
  skipForward: SkipSeconds;
  skipBack: SkipSeconds;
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
}

/** profile's settings as the replica holds them, else as the kept Me did, before the first snapshot. */
export async function readProfile(host: PrefsHost, profile: Profile): Promise<ProfileSettings> {
  const replica = host.session?.replica;
  const kept = (host.me?.profiles.find((p) => p.id === profile.id) ?? profile) as Profile;
  const fromMe = (): ProfileSettings => ({
    kind: kept.kind,
    hideKidsContent: kept.hideKidsContent === true,
    autoplay: kept.autoplay !== false,
    skipForward: kept.skipForwardSeconds ?? 10,
    skipBack: kept.skipBackSeconds ?? 10,
    audioLanguage: kept.audioLanguage,
    subtitleLanguage: kept.subtitleLanguage,
    homeRows: homeRowsOf(kept.homeRows ?? []),
  });
  if (!replica) return fromMe();
  try {
    const rows = await replica.read((db) =>
      db.all(
        'SELECT kind, hide_kids_content, no_autoplay, skip_forward_seconds, skip_back_seconds, ' +
          `audio_language, subtitle_language FROM account WHERE id = ${ID}`,
        [profile.id],
      ),
    );
    if (!rows.length) return fromMe();
    const r = rows[0];
    return {
      kind: r.kind as Profile['kind'],
      hideKidsContent: Number(r.hide_kids_content) === 1,
      autoplay: Number(r.no_autoplay) !== 1,
      skipForward: Number(r.skip_forward_seconds ?? 10) as SkipSeconds,
      skipBack: Number(r.skip_back_seconds ?? 10) as SkipSeconds,
      audioLanguage: r.audio_language ? String(r.audio_language) : undefined,
      subtitleLanguage: r.subtitle_language ? String(r.subtitle_language) : undefined,
      homeRows: homeRowsOf(await readSettings(replica, profile.id)),
    };
  } catch (e) {
    if (e instanceof ReplicaEmpty) return fromMe();
    throw e;
  }
}

/** Continue watching is always first and is no setting. */
const homeRowsOf = (rows: RowSetting[]): HomeRowSetting[] =>
  rows.filter((r): r is HomeRowSetting => r.kind !== 'continue_watching');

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
}

/** The replica's column each scalar preference lands in, with its stored form. */
const COLUMNS: [keyof Preferences, string, (v: unknown) => string | number | null][] = [
  ['color', 'color', String],
  ['hideKidsContent', 'hide_kids_content', Number],
  ['autoplay', 'no_autoplay', (v) => Number(!v)],
  ['skipForwardSeconds', 'skip_forward_seconds', Number],
  ['skipBackSeconds', 'skip_back_seconds', Number],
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

/** The next amount after current, the first after the last. */
export const nextSkip = (current: SkipSeconds): SkipSeconds =>
  SKIPS[(SKIPS.indexOf(current) + 1) % SKIPS.length];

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

/** Preferences' top-level sections, in order: a kid's Playback alone, Household only where there is one to show. */
export type Section =
  | 'browsing'
  | 'playback'
  | 'device'
  | 'household'
  | 'whats-new'
  | 'troubleshooting';

export const SECTIONS: Record<Section, {title: string; detail: string}> = {
  browsing: {
    title: 'Browsing',
    detail: 'What you browse, and which rows Home shows in what order.',
  },
  playback: {title: 'Playback', detail: 'Autoplay, and how far a click on the remote jumps.'},
  device: {title: 'This Fire TV', detail: 'For every profile on this Fire TV.'},
  household: {title: 'Household', detail: 'The adults and kids of this household.'},
  'whats-new': {title: 'What’s new', detail: 'What each update of Rabbit Ears changed on Fire TV.'},
  troubleshooting: {
    title: 'Troubleshooting',
    detail: 'This Fire TV’s details for your server’s admin, and ways to start over.',
  },
};

export function sections(kid: boolean, household: boolean): Section[] {
  return kid
    ? ['playback']
    : (Object.keys(SECTIONS) as Section[]).filter((s) => s !== 'household' || household);
}

/** What the section is set to, beside its name; none where it has nothing to name. */
export function sectionSummary(
  section: Section,
  s: ProfileSettings | undefined,
  memory: ProfileMemory,
  household?: string,
): string | undefined {
  switch (section) {
    case 'browsing':
      return s?.kind === 'adult'
        ? s.hideKidsContent
          ? 'Kids’ content hidden'
          : 'Kids’ content shown'
        : undefined;
    case 'playback':
      return s && `${s.skipForward} s ahead, ${s.skipBack} s back`;
    case 'device':
      return `Remember profile ${memory.remember ? 'on' : 'off'}`;
    case 'household':
      return household;
    case 'whats-new':
    case 'troubleshooting':
      return undefined;
  }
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

/** This device's own settings, kept across launches. */
export class ProfileMemory {
  constructor(private storage: Storage) {}

  /** Opens as the last profile used, without Who's watching. */
  get remember(): boolean {
    return this.storage.get('remember') === '1';
  }
  set remember(on: boolean) {
    this.storage.set('remember', on ? '1' : undefined);
    if (!on) this.skipPin = false;
  }

  /** Does not ask that profile's PIN when the app opens. */
  get skipPin(): boolean {
    return this.storage.get('skip-pin') === '1';
  }
  set skipPin(on: boolean) {
    this.storage.set('skip-pin', on ? '1' : undefined);
  }

  get lastProfile(): string | undefined {
    return this.storage.get('last-profile');
  }
  set lastProfile(profileId: string | undefined) {
    this.storage.set('last-profile', profileId);
  }

  /** Forgets everything this device holds. */
  forget() {
    for (const key of ['remember', 'skip-pin', 'last-profile']) this.storage.set(key);
  }

  /**
   * The profile a launch continues as, when remembering and it is still in
   * the household; one with a PIN only when its PIN is skipped. Else Who's
   * watching shows.
   */
  resume(profiles: Profile[]): Profile | undefined {
    if (!this.remember) return undefined;
    const p = profiles.find((x) => x.id === this.lastProfile);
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
  recent: Schemas['ClientError'][];
  osVersion: string;
}

/** The page's details as they stand; a server that doesn't answer leaves it offline. */
export async function troubleshooting(host: TroubleshootingHost): Promise<TroubleshootingDetails> {
  const session = host.session;
  let health: Schemas['Health'] | undefined;
  try {
    health = await ok(host.api.GET('/health'));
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
  const span = (low: number, high: number) => (low === high ? `${low}` : `${low}–${high}`);
  const rows: [string, string | undefined][] = [
    ['Server', host.base],
    ['Server version', health?.version ?? 'Unknown'],
    ['Built for API', API_VERSION],
    [
      'Sync schema',
      ranges ? `This app 1 · server ${span(ranges.schemaMin, ranges.schemaMax)}` : 'This app 1',
    ],
    ['Last sync', lastSync(engine, health !== undefined)],
    ['Library replica', `Version ${version ?? 'none'}`],
    ['Device', me && `${me.device.name} · ${me.device.id}`],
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

function lastSync(engine: SyncSession['engine'] | undefined, online: boolean): string {
  const state = engine?.unsupported ? 'Needs update' : online ? 'Synced' : 'Offline';
  const at = engine?.lastSyncMs ? new Date(engine.lastSyncMs).toLocaleString() : 'Never';
  return `${at} · ${state}`;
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
