// The app from launch to sign-out: which server, the device's sign-in, the
// household's profiles, the active profile and the sync session behind them.
// Screens read its state and call its methods; it knows no screen.
import {
  API_BASE,
  ApiError,
  createApi,
  ok,
  serverUrl,
  type Api,
  type Schemas,
  type ServerUrl,
} from '@rabbit-ears/core';
import type {Reporter} from '@rabbit-ears/core/report';
import {ProfileMemory, moveDevice} from './account';
import {followKinds} from './features';
import {PLATFORM} from './link';
import {
  checked,
  leastMe,
  refusedOwn,
  serverMismatch,
  usableMe,
  usableSignIn,
  type Mismatch,
} from './mismatch';
import {ServerCheck} from './reach';
import type {Folder} from '../sync/db';
import {SyncSession} from '../sync/session';
import type {Found} from './server';
import {APP_VERSION, CLIENT_HEADERS} from './version';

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
  | {kind: 'household'; households: Schemas['HouseholdChoice'][]; name?: string}
  /** pin: at launch, the remembered PIN profile, whose PIN pad opens first. */
  | {kind: 'who'; pin?: Profile}
  | {kind: 'browsing'}
  /** The server answered the launch with what this build can't use; the sign-in is kept. */
  | {kind: 'mismatched'; mismatch: Mismatch};

export type Profile = Schemas['Account'];

/** The <Image> source of an image path on base's server, sent with token; none for a path off it. */
export function imageSource(
  base: string | undefined,
  token: string,
  path: string | undefined,
): {uri: ServerUrl; headers: Record<string, string>} | undefined {
  const uri = serverUrl(base, path);
  return uri && {uri, headers: {...CLIENT_HEADERS, Authorization: `Bearer ${token}`}};
}

export interface ModelOptions {
  storage: Storage;
  folder: Folder;
  reporter: Reporter;
  fetch?: (req: Request) => Promise<Response>;
  deviceModel: string;
}

const KEYS = {base: 'server', token: 'token', me: 'me', zone: 'zone', version: 'server-version'};

export class AppModel {
  phase: Phase = {kind: 'starting'};
  base: string | undefined;
  me: Schemas['Me'] | undefined;
  profile: Profile | undefined;
  session: SyncSession | undefined;
  /** The server's Health as last answered this launch, which alone says what the server can do. */
  health: Schemas['Health'] | undefined;
  /** The last line the person should read, until shown. */
  notice: string | undefined;
  private token: string | undefined;
  private client: Api | undefined;
  private listeners = new Set<() => void>();
  private background = false;
  /** Ends the follow of household events, which keep Me current while browsing. */
  private stopHousehold: (() => void) | undefined;
  /** The last lock sent, settled once answered. */
  private locking: Promise<void> | undefined;
  /** Proves answers by the server's id in the kept Me, which sign-in and each read of /me keep. */
  private check = new ServerCheck({
    fetch: (req) => this.send(req),
    serverId: () => this.me?.serverKey?.serverId,
  });

  constructor(private o: ModelOptions) {
    o.reporter.version = APP_VERSION;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The signed-in client. */
  get api(): Api {
    if (!this.client) throw new Error('Not signed in.');
    return this.client;
  }

  /** The server answers only plain http. */
  get plain(): boolean {
    return !!this.base?.startsWith('http:');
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

  /**
   * The server's version as it last reported it, for Troubleshooting to show.
   * What the server can do is read only from a Health it answers this launch.
   */
  get serverVersion(): string | undefined {
    return this.o.storage.get(KEYS.version);
  }

  /** What this device keeps across launches, for the settings that are its own. */
  get storage(): Storage {
    return this.o.storage;
  }

  /** The signed-in adult's Remember profile and Skip PIN here; account ids are per server. */
  get memory(): ProfileMemory {
    const account = this.me?.account?.id;
    return new ProfileMemory(this.o.storage, account && `${this.base} ${account}`);
  }

  /** The app's error reporter, whose recent errors Troubleshooting lists. */
  get reporter(): Reporter {
    return this.o.reporter;
  }

  /** A stream or preview path the server gives, on the server's origin; none for one off it. */
  url(path: string | undefined): ServerUrl | undefined {
    return serverUrl(this.base, path);
  }

  /**
   * The <Image> source of an image path the server gives, sent with the device's token; none
   * signed out or for a path off the server, so the token never leaves the server's origin.
   */
  image(path: string | undefined) {
    return this.token ? imageSource(this.base, this.token, path) : undefined;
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
    await this.who(true);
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
    const result = await checked(
      () =>
        ok(
          this.anonymous(found).POST('/auth/sign-in', {
            body: {email, password, deviceName: this.o.deviceModel, platform: PLATFORM},
          }),
        ),
      usableSignIn,
      (refusal) => this.mismatch(found.base, refusal),
    );
    await this.signedIn(found, result);
  }

  /**
   * The mismatch the server at base names now, by refusal when it refused
   * this build as too old, else by its Health; none when Health gives no answer.
   */
  mismatch(base: string, refusal?: unknown): Promise<Mismatch | undefined> {
    return serverMismatch(this.fetch(), base, refusal);
  }

  /** Asks the server again from a mismatch, going on as a launch does once its Me can be used. */
  async retry() {
    this.go({kind: 'starting'});
    await this.refreshMe();
    if (this.phase.kind === 'starting') await this.who(true);
  }

  /** Keeps the device's token and household, and opens Who's watching. */
  async signedIn(found: Found, result: Schemas['SignInResult']) {
    this.o.storage.set(KEYS.base, found.base);
    this.o.storage.set(KEYS.token, result.token);
    this.keepHealth(found.health);
    this.connect(found.base, result.token);
    this.keepLeast('sign-in.me', result.me);
    await this.openSession();
    const households = result.households ?? [];
    if (households.length > 1)
      return this.go({kind: 'household', households, name: found.health.serverName});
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
   * A launch continues as the remembered profile, else Who's watching, which
   * locks the device; a sign-in always shows it. A PIN profile continues only
   * while the device stayed unlocked on it, since the server unlocks one only
   * with its PIN; a launch asks for that PIN at once.
   */
  private async who(launch = false) {
    const memory = this.memory;
    const p = launch ? memory.resume(this.profiles) : undefined;
    const unlocked = !!p && this.me?.activeProfileId === p.id && !this.me?.locked;
    if (p && (!p.hasPin || unlocked)) {
      try {
        return await this.choose(p, undefined, unlocked);
      } catch (e) {
        this.o.reporter.report('launch.resume', e);
      }
    }
    const remembered = launch ? memory.remembered(this.profiles) : undefined;
    this.go({kind: 'who', pin: remembered?.hasPin ? remembered : undefined});
    if (!this.me?.locked) await this.lock();
  }

  /**
   * Makes profile the server's active one, sending its queue first; the server
   * checks the PIN. Already active on an unlocked device, nothing is sent.
   */
  async choose(profile: Profile, pin?: string, active = false) {
    if (!active) {
      // Who's watching shows before its lock is answered; a lock taken after this unlock undoes it.
      await this.locking;
      if (this.session && !this.session.replica.isEmpty) await this.session.queue.flush();
      await ok(
        this.api.POST('/profiles/{profileId}/unlock', {
          params: {path: {profileId: profile.id}},
          body: pin ? {pin} : {},
        }),
      );
      if (this.me) this.keepMe({...this.me, activeProfileId: profile.id, locked: false});
    }
    this.memory.lastProfile = profile.id;
    this.profile = profile;
    if (this.session) {
      this.session.replica.profile = profile.id;
      this.session.follow();
      this.session.catchUp();
      // A follow begun before Switch may be waiting out the locked device's refusals.
      this.session.engine.wake();
    }
    this.go({kind: 'browsing'});
    this.followHousehold();
  }

  /**
   * While browsing, reads Me again on each household event, which carries the requests setting
   * among others. It waits for a Health this launch, whose features it follows by.
   */
  private followHousehold() {
    const health = this.health;
    if (this.stopHousehold || this.phase.kind !== 'browsing' || !health || !this.client) return;
    this.stopHousehold = followKinds(
      this.api,
      ['household'],
      {
        onEvents: (events) => {
          if (!events.length || events.some((e) => e.kind === 'household'))
            this.refreshProfile().catch(() => {});
        },
      },
      health,
    );
  }

  /** Back to Who's watching, the device locked there; it shows once the queue has gone. */
  async switchProfile() {
    const locked = this.lock();
    // Joins the lock's own flush, so a server that does not answer is waited on once.
    await this.session?.lastFlush();
    this.profile = undefined;
    if (this.session) this.session.replica.profile = undefined;
    this.go({kind: 'who'});
    await locked;
  }

  /**
   * Holds the device at Who's watching; a server that does not answer leaves
   * it as it was. The queue goes first: a locked device's PIN profile changes
   * are refused.
   */
  private lock(): Promise<void> {
    this.locking = (async () => {
      await this.session?.lastFlush();
      await ok(this.api.POST('/me/lock'));
      if (this.me) this.keepMe({...this.me, locked: true});
    })().catch(() => {});
    return this.locking;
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
    this.health = undefined;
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

  /**
   * The platform put the app in the background, or brought it back: sync
   * waits on no doorbell there, and catches up once back.
   */
  setBackground(background: boolean) {
    if (background === this.background) return;
    this.background = background;
    if (background) this.session?.engine.suspend();
    else this.session?.engine.resume();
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
      fetch: this.o.reporter.wrap(this.lockedOut(this.check.wrap(base))),
      tokens: {get: () => this.token},
      identity: this.identity,
    });
  }

  /**
   * fetch, back to Who's watching once the server answers a request sent
   * while browsing with device_locked; one sent before a pick or a switch is
   * stale and dropped.
   */
  private lockedOut(fetch: (req: Request) => Promise<Response>) {
    return async (req: Request) => {
      const shown = this.phase;
      const res = await fetch(req);
      if (res.status !== 403 || shown.kind !== 'browsing') return res;
      const error = await res
        .clone()
        .json()
        .catch(() => undefined);
      if (error?.code === 'device_locked' && this.phase === shown) {
        if (this.me) this.keepMe({...this.me, locked: true});
        this.profile = undefined;
        if (this.session) this.session.replica.profile = undefined;
        this.go({kind: 'who'});
      }
      return res;
    };
  }

  private identity = () => ({deviceModel: this.o.deviceModel});

  private fetch() {
    return this.o.reporter.wrap((req) => this.send(req));
  }

  /** Sends req as this client, as every request to a server goes. */
  send = (req: Request): Promise<Response> => {
    for (const [name, value] of Object.entries(CLIENT_HEADERS)) req.headers.set(name, value);
    return this.o.fetch ? this.o.fetch(req) : globalThis.fetch(req);
  };

  private async openSession() {
    await this.session?.end(false);
    this.session = await SyncSession.open({
      folder: this.o.folder,
      api: this.api,
      base: this.base!,
      token: this.token!,
      headers: CLIENT_HEADERS,
      stands: () => this.check.stands(this.base!),
      signOut: () => this.signOut(),
      notice: (m) => this.tell(m),
      report: (c, e) => this.o.reporter.report(c, e),
    });
    if (this.background) this.session.engine.suspend();
  }

  /**
   * The household as the server has it now; out of reach, as kept. Only the
   * server's own unauthorized signs out; a proxy's 401 does not. A Me that
   * can't be used, or the server's own refusal, is a mismatch when the
   * server names one, else as out of reach. An answer read while the person
   * picked or switched is stale and dropped; one that says the device browses
   * locked, or as another profile, goes back through Who's watching.
   */
  private async refreshMe() {
    const shown = this.phase;
    let me: unknown;
    let refusal: unknown;
    try {
      me = await ok(this.api.GET('/me'));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'unauthorized') return this.signOut();
      if (!refusedOwn(e) && !(e instanceof SyntaxError)) return;
      refusal = e;
    }
    if (!leastMe(me)) {
      const mismatch = await this.mismatch(this.base!, refusal);
      if (mismatch) this.go({kind: 'mismatched', mismatch});
      return;
    }
    if (this.phase === shown) {
      this.keepLeast('launch.me', me as Schemas['Me']);
      const fresh = this.me!;
      const id = this.profile?.id;
      if (
        shown.kind === 'browsing' &&
        (fresh.locked || fresh.activeProfileId !== id || !this.profiles.some((p) => p.id === id))
      ) {
        this.profile = undefined;
        if (this.session) this.session.replica.profile = undefined;
        await this.who(true);
      }
    }
    // Out of reach, what is kept stays as it was.
    await this.readHealth().catch(() => {});
  }

  /** The server's Health, kept for later launches unless the device signed out before the answer. */
  async readHealth(): Promise<Schemas['Health']> {
    const api = this.api;
    const health = await ok(api.GET('/health'));
    if (this.client === api) this.keepHealth(health);
    return health;
  }

  private keepHealth(health: Schemas['Health']) {
    this.health = health;
    this.o.storage.set(KEYS.zone, health.timeZone);
    this.o.storage.set(KEYS.version, health.version);
    this.followHousehold();
  }

  /** Reads /me again, so the active profile shows what a save changed, as the web client's does. */
  async refreshProfile() {
    this.keepMe(await ok(this.api.GET('/me')));
  }

  /**
   * Keeps what of me launch needs, reporting as context a Me that did not
   * read whole; one without a usable profile, which no check lets through, as it came.
   */
  private keepLeast(context: string, me: Schemas['Me']) {
    const least = leastMe(me);
    if (least && !usableMe(me))
      this.o.reporter.report(context, new Error('Part of Me could not be read.'));
    this.keepMe(least ?? me);
  }

  private keepMe(me: Schemas['Me']) {
    this.me = me;
    const active = me.profiles?.find((p) => p.id === this.profile?.id);
    if (active) this.profile = active;
    this.o.storage.set(KEYS.me, JSON.stringify(me));
    this.changed();
  }

  private go(phase: Phase) {
    if (phase.kind !== 'browsing') {
      this.stopHousehold?.();
      this.stopHousehold = undefined;
    }
    this.phase = phase;
    this.changed();
  }

  changed() {
    this.listeners.forEach((l) => l());
  }
}
