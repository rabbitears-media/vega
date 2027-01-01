// The replica of the signed-in server, the queue of this device's actions on
// it and the engine that keeps it in step, from sign-in to sign-out.
import {API_BASE, ApiError, serverUrl, type Api} from '@rabbit-ears/core';
import type {Folder} from './db';
import {SyncEngine} from './engine';
import {ActionQueue} from './queue';
import {Replica} from './replica';
import {API_VERSION, REPLAY_VERSION} from './version';

/** The longest a sign-out or a profile switch waits for the queue to reach the server. */
const LAST_FLUSH = 3000;

interface SessionOptions {
  folder: Folder;
  api: Api;
  /** The server's origin. */
  base: string;
  token: string;
  /** Sent with the snapshot's download besides the token. */
  headers?: Record<string, string>;
  /** Throws, as a failed connection does, unless whatever answered at base is the server. */
  stands?(): Promise<void>;
  signOut(): Promise<void>;
  /** What the person should read: a rejected change, the queue lost, the server too new. */
  notice(message: string): void;
  report(context: string, e: unknown): void;
}

/** The line a person reads when the server refused one of their changes. */
function rejected(operation: string): string {
  const named: [string, string][] = [
    ['Share', 'a playlist share'],
    ['Playlist', 'a playlist'],
    ['Collection', 'a collection'],
    ['Station', 'a station'],
    ['WatchState', 'watch progress'],
    ['Kids', 'a kids’ content setting'],
    ['recordPlay', 'a play'],
    ['Preferences', 'profile settings'],
    ['Favorite', 'a favorite'],
  ];
  return `Couldn’t save ${named.find(([k]) => operation.includes(k))?.[1] ?? 'a change'}.`;
}

export class SyncSession {
  private following = false;

  private constructor(
    readonly replica: Replica,
    readonly queue: ActionQueue,
    readonly engine: SyncEngine,
    private o: SessionOptions,
  ) {}

  /** Opens what the folder keeps, and catches up off the way in. */
  static async open(o: SessionOptions): Promise<SyncSession> {
    const replica = new Replica(o.folder);
    await replica.open().catch((e) => o.report('launch.replica', e));
    if (replica.unopened) o.report('launch.replica', new Error(replica.unopened));
    if (replica.lostActions) o.notice('Some changes made offline were lost.');
    await replica.dropOutdated();
    let engine: SyncEngine | undefined;
    const queue = new ActionQueue({
      replica,
      api: o.api,
      notice: (operation, code) => {
        if (code === 'not_replayable' || code === 'bad_request')
          o.report('sync.replay', new Error(`${operation} was rejected as ${code}`));
        o.notice(rejected(operation));
      },
      afterFlush: () => engine?.wake(),
    });
    let refused = false;
    engine = new SyncEngine({
      replica,
      api: o.api,
      base: o.base,
      flush: async () => {
        // No replica yet to send against: the snapshot comes first.
        if (replica.isEmpty) return;
        const f = await queue.flush();
        if (f.kind === 'refused') throw f.error;
        if (f.kind === 'done') return;
        // Once, so the pull reads the ranges that say what to update; ranges that
        // still take this build would only meet the same actions again, with no wait.
        if (f.kind === 'unsupported' && refused) session.told(true);
        if (f.kind !== 'unsupported' || refused) throw new Error('Actions wait unsent.');
        refused = true;
      },
      signOut: o.signOut,
      snapshot: async (schema, name) => {
        const url = serverUrl(o.base, `${API_BASE}/sync/snapshot?schema=${schema}`);
        if (!url) throw new Error(`The server address ${o.base} is not one to sign in at.`);
        const status = await o.folder.download(url, name, {
          ...o.headers,
          Authorization: `Bearer ${o.token}`,
        });
        if (status !== 200) {
          await o.folder.remove(name).catch(() => {});
          await o.stands?.();
          // A download gives no body to tell the server's own unauthorized from a proxy's 401;
          // the next page the server answers says it.
          throw new ApiError('The snapshot failed.', status);
        }
      },
    });
    const session = new SyncSession(replica, queue, engine, o);
    session.catchUp();
    session.checkOpened();
    return session;
  }

  /**
   * Checks the replica open found once the pass begun at open settles, off
   * the launch's way; a damaged one gives way to a snapshot.
   */
  private async checkOpened() {
    await this.engine.catchUp().catch(() => {});
    try {
      if (!(await this.replica.checkOpened())) return;
    } catch (e) {
      return this.o.report('launch.replica', e);
    }
    this.o.report('launch.replica', new Error('The replica is damaged.'));
    this.catchUp();
  }

  /** One pass now; its failure is the follow loop's to retry. */
  catchUp() {
    this.engine.catchUp().then(
      () => this.told(),
      () => {},
    );
  }

  /** Keeps the replica current on each ring of the server's doorbell until end. */
  follow() {
    if (this.following) return;
    this.following = true;
    this.engine.follow().finally(() => {
      this.following = false;
      this.told();
    });
  }

  /**
   * Stops syncing and closes the replica, keeping its files. wipe, for a
   * replica no longer this device's, first gives the queue LAST_FLUSH to reach
   * the server, then deletes the replica and whatever is still unsent.
   */
  async end(wipe: boolean) {
    this.engine.stop();
    if (wipe) await this.lastFlush();
    this.queue.stop();
    await (wipe ? this.replica.wipe() : this.replica.close()).catch(() => {});
  }

  /** Gives the queue up to LAST_FLUSH to reach the server; what it leaves stays queued. */
  async lastFlush() {
    if (this.replica.isEmpty) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.queue.flush(),
        new Promise((r) => (timer = setTimeout(r, LAST_FLUSH))),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private toldUnsupported = false;
  /** Says once what to update, when the engine stopped or, with refused, the server replays none of this build's actions. */
  private told(refused = false) {
    if (!(this.engine.unsupported || refused) || this.toldUnsupported) return;
    this.toldUnsupported = true;
    const server = this.engine.ranges?.apiMax;
    if (this.engine.serverOlder)
      return this.o.notice(
        'Update the Rabbit Ears server to keep this device in sync.' +
          (server
            ? ` The server runs Rabbit Ears ${server}; this app needs ${REPLAY_VERSION} or later.`
            : ''),
      );
    this.o.notice(
      'Update this app to keep this device in sync.' +
        (server
          ? ` The server runs Rabbit Ears ${server}; this app was built for ${API_VERSION}.`
          : ''),
    );
  }
}
