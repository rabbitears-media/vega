// The app from launch to sign-out: which server, the device's sign-in, the
// household's profiles, the active profile and the sync session behind them.
// Screens read its state and call its methods; it knows no screen.
import {API_BASE, ApiError, createApi, ok, type Api, type Schemas} from '@rabbit-ears/core';
import type {Reporter} from '@rabbit-ears/core/report';
import {ProfileMemory, moveDevice} from './account';
import {PLATFORM} from './link';
import type {Folder} from '../sync/db';
import {SyncSession} from '../sync/session';
import type {Found} from './server';

/** Strings kept across launches. */
export interface Storage {
  get(key: string): string | undefined;
  /** Forgets key when value is undefined. */
  set(key: string, value?: string): void;
}

export type Phase =
  | {kind: 'starting'}
  | {kind: 'server'}
  /** The server answered only plain http, which the person must accept. */
  | {kind: 'unencrypted'; found: Found}
  | {kind: 'sign-in'; found: Found}
  /** A password sign-in of an adult in several households: which one this device is in. */
  | {kind: 'household'; households: Schemas['HouseholdChoice'][]}
  | {kind: 'who'}
  | {kind: 'browsing'};

export type Profile = Schemas['Account'];

export interface ModelOptions {
  storage: Storage;
  folder: Folder;
  reporter: Reporter;
  fetch?: (req: Request) => Promise<Response>;
  deviceModel: string;
}

const KEYS = {base: 'server', token: 'token', me: 'me', zone: 'zone'};

export class AppModel {
  phase: Phase = {kind: 'starting'};
  base: string | undefined;
  me: Schemas['Me'] | undefined;
  profile: Profile | undefined;
  session: SyncSession | undefined;
  /** The last line the person should read, until shown. */
  notice: string | undefined;
  private token: string | undefined;
  private client: Api | undefined;
  private listeners = new Set<() => void>();

  constructor(private o: ModelOptions) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The signed-in client. */
  get api(): Api {
    if (!this.client) throw new Error('Not signed in.');
    return this.client;
  }

  /** The household's profiles Who's watching offers. */
  get profiles(): Profile[] {
    return (this.me?.profiles ?? []).filter((p) => !p.pending && !p.revokedAt);
  }

  /**
   * The IANA time zone the server keeps local time in, as it last reported
   * it, for station days and hours; none when it names none.
   */
  get serverZone(): string | undefined {
    return this.o.storage.get(KEYS.zone);
  }

  /** What this device keeps across launches, for the settings that are its own. */
  get storage(): Storage {
    return this.o.storage;
  }

  /** The app's error reporter, whose recent errors Troubleshooting lists. */
  get reporter(): Reporter {
    return this.o.reporter;
  }

  /** An image or stream URL path the server gives, made absolute. */
  url(path: string): string {
    return this.base + path;
  }

  /** The header artwork and streams need. */
  get auth(): Record<string, string> {
    return this.token ? {Authorization: `Bearer ${this.token}`} : {};
  }

  /** Picks up the kept sign-in: Who's watching when there is one, else the server. */
  async start() {
    const base = this.o.storage.get(KEYS.base);
    const token = this.o.storage.get(KEYS.token);
    const me = this.o.storage.get(KEYS.me);
    if (!base || !token) return this.go({kind: 'server'});
    this.connect(base, token);
    if (me) this.me = JSON.parse(me);
    await this.openSession();
    await this.who();
    await this.refreshMe();
  }

  /** A server found: plain http waits for the person to accept it. */
  chose(found: Found) {
    this.go(found.encrypted ? {kind: 'sign-in', found} : {kind: 'unencrypted', found});
  }

  accept(found: Found) {
    this.go({kind: 'sign-in', found});
  }

  /** The anonymous client for sign-in at found. */
  anonymous(found: Found): Api {
    return createApi({
      baseUrl: found.base + API_BASE,
      fetch: this.fetch(),
      identity: this.identity,
    });
  }

  async signInWithPassword(found: Found, email: string, password: string) {
    const result = await ok(
      this.anonymous(found).POST('/auth/sign-in', {
        body: {email, password, deviceName: this.o.deviceModel, platform: PLATFORM},
      }),
    );
    await this.signedIn(found, result);
  }

  /** Keeps the device's token and household, and opens Who's watching. */
  async signedIn(found: Found, result: Schemas['SignInResult']) {
    this.o.storage.set(KEYS.base, found.base);
    this.o.storage.set(KEYS.token, result.token);
    this.o.reporter.version = found.health.version;
    this.o.storage.set(KEYS.zone, found.health.timeZone);
    this.connect(found.base, result.token);
    this.keepMe(result.me);
    await this.openSession();
    const households = result.households ?? [];
    if (households.length > 1) return this.go({kind: 'household', households});
    await this.who();
  }

  /** Puts the device in the household picked; a refusal leaves the choice showing. */
  async chooseHousehold(choice: Schemas['HouseholdChoice']) {
    if (this.phase.kind !== 'household') return;
    const me = await moveDevice(
      {api: this.api, households: this.phase.households, session: this.session},
      choice,
    );
    if (me) this.keepMe(me);
    await this.who();
  }

  /**
   * Continues as the remembered profile, else Who's watching. A PIN profile
   * continues only while the device stayed unlocked on it, since the server
   * unlocks one only with its PIN.
   */
  private async who() {
    const p = new ProfileMemory(this.o.storage).resume(this.profiles);
    const unlocked = !!p && this.me?.activeProfileId === p.id && !this.me?.locked;
    if (p && (!p.hasPin || unlocked)) {
      try {
        return await this.choose(p, undefined, unlocked);
      } catch (e) {
        this.o.reporter.report('launch.resume', e);
      }
    }
    this.go({kind: 'who'});
  }

  /**
   * Makes profile the server's active one, sending its queue first; the server
   * checks the PIN. Already active on an unlocked device, nothing is sent.
   */
  async choose(profile: Profile, pin?: string, active = false) {
    if (!active) {
      if (this.session && !this.session.replica.isEmpty) await this.session.queue.flush();
      await ok(
        this.api.POST('/profiles/{profileId}/unlock', {
          params: {path: {profileId: profile.id}},
          body: pin ? {pin} : {},
        }),
      );
    }
    new ProfileMemory(this.o.storage).lastProfile = profile.id;
    this.profile = profile;
    if (this.session) {
      this.session.replica.profile = profile.id;
      this.session.follow();
      this.session.catchUp();
    }
    this.go({kind: 'browsing'});
  }

  /** Back to Who's watching, the device locked there. */
  async switchProfile() {
    this.profile = undefined;
    if (this.session) this.session.replica.profile = undefined;
    this.go({kind: 'who'});
    await ok(this.api.POST('/me/lock')).catch(() => {});
  }

  /** Signs out here and on the server, dropping the replica and what it has not sent. */
  async signOut() {
    const api = this.client;
    await this.session?.end(true);
    this.session = undefined;
    if (api) await ok(api.POST('/auth/sign-out')).catch(() => {});
    for (const key of Object.values(KEYS)) this.o.storage.set(key);
    this.client = undefined;
    this.token = undefined;
    this.me = undefined;
    this.profile = undefined;
    this.go({kind: 'server'});
  }

  /** Drops the replica and what it has not sent, then loads the snapshot again, signed in as before. */
  async clearLocalData() {
    await this.session?.end(true);
    await this.openSession();
    if (this.profile && this.session) {
      this.session.replica.profile = this.profile.id;
      this.session.follow();
    }
    this.changed();
  }

  /** Reports e, and shows message when given. */
  fail(context: string, e: unknown, message?: string) {
    this.o.reporter.report(context, e);
    if (message) this.tell(message);
  }

  tell(message: string | undefined) {
    this.notice = message;
    this.changed();
  }

  private connect(base: string, token: string) {
    this.base = base;
    this.token = token;
    this.client = createApi({
      baseUrl: base + API_BASE,
      fetch: this.fetch(),
      tokens: {get: () => this.token},
      identity: this.identity,
    });
  }

  private identity = () => ({deviceModel: this.o.deviceModel});

  private fetch() {
    const base = this.o.fetch ?? ((req: Request) => globalThis.fetch(req));
    return this.o.reporter.wrap(base);
  }

  private async openSession() {
    await this.session?.end(false);
    this.session = await SyncSession.open({
      folder: this.o.folder,
      api: this.api,
      base: this.base!,
      token: this.token!,
      signOut: () => this.signOut(),
      notice: (m) => this.tell(m),
      report: (c, e) => this.o.reporter.report(c, e),
    });
  }

  /** The household as the server has it now; out of reach, as kept. */
  private async refreshMe() {
    try {
      this.keepMe(await ok(this.api.GET('/me')));
      const health = await ok(this.api.GET('/health'));
      this.o.reporter.version = health.version;
      this.o.storage.set(KEYS.zone, health.timeZone);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) await this.signOut();
    }
  }

  private keepMe(me: Schemas['Me']) {
    this.me = me;
    this.o.storage.set(KEYS.me, JSON.stringify(me));
    this.changed();
  }

  private go(phase: Phase) {
    this.phase = phase;
    this.changed();
  }

  private changed() {
    this.listeners.forEach((l) => l());
  }
}
