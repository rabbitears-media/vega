// Watch Together on one title, from its details through the player, and the
// banner that offers one this device is not in. The server holds the shared
// state; `Sync` from the core package keeps a player in step with it, and this
// model keeps the lobby: who is here, joining and leaving, and the start.
import {WATCH_TOGETHER} from '@rabbit-ears/core/copy';
import {ApiError, ok, type Api} from '@rabbit-ears/core';
import type {LiveEvent} from '@rabbit-ears/core/live';
import {
  join,
  listed,
  mine,
  named,
  others,
  people,
  quit,
  Sync,
  type Member,
  type Port,
  type Together,
} from '@rabbit-ears/core/together';
import {followKinds} from './features';
import {WATCH_TOGETHER_KINDS, WATCH_TOGETHER_STATUSES, known} from './known';

export type {Member, Port, Together};

/** An open one found on a title that this device may join. */
const isOpen = (wt: Together) => wt.status !== 'ended';
const inIt = (wt: Together, me: string) => wt.members.some((m) => mine(m, me));

/** What closing the player says while others watch on; nothing alone, which closes without asking. */
export function stillWatching(wt: Together, me: string): string | undefined {
  const names = others(wt, me);
  return names.length
    ? `${listed(names)} ${names.length === 1 ? 'is' : 'are'} still watching ${wt.title}.`
    : undefined;
}

/** "In sync with Helga and Jason", or "Watch Together" alone in it. */
export function syncLabelFor(wt: Together, me: string): string {
  const names = others(wt, me);
  return names.length ? `In sync with ${listed(names)}` : WATCH_TOGETHER;
}

/** The wait before a list that failed is asked again. */
const POLL_MS = 5000;
/** A viewer that closes and comes back within this keeps its place, as a player rebuilt in place does. */
const GRACE_MS = 500;
const NOTICE_MS = 4000;

export interface TogetherOptions {
  api: Api;
  itemId: string;
  /** The active profile. */
  profileId: string;
  sleep?: (ms: number) => Promise<void>;
}

export class TogetherModel {
  /** The one this device is a member of, in its lobby or started. */
  current: Together | undefined;
  /** An open one on this title this device is not in, for Join. */
  invite: Together | undefined;
  error: string | undefined;
  /** Set when it ends without this device leaving; `notice` names who ended it, when another did. */
  ending: {notice?: string} | undefined;
  /** "Helga left", for a few seconds after members leave one that goes on. */
  leftNotice: string | undefined;
  /** Opens the player at a position, once, when a start is heard while no player is attached. */
  onStart?: (positionMs: number) => void;

  private sync: Sync | undefined;
  private left = new Set<string>();
  private listeners = new Set<() => void>();
  private viewers = 0;
  /** Screens that show it while hidden; while every viewer is, nothing is asked. */
  private hidden = 0;
  private running = false;
  /** Bumped to stop the poll: only the loop started with the latest value goes on. */
  private generation = 0;
  private abort: AbortController | undefined;
  /** Ends the poll's wait for an event; set while it waits. */
  private wake: (() => void) | undefined;
  private startRequested = false;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private sleep: (ms: number) => Promise<void>;

  constructor(private o: TogetherOptions) {
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A member of one nobody has played yet. */
  get inLobby(): boolean {
    return this.current?.started === false;
  }

  /** "In sync with Helga and Jason", or "Watch Together" alone in it. */
  get syncLabel(): string | undefined {
    return this.current && syncLabelFor(this.current, this.o.profileId);
  }

  /** "Watch Together · 3 here", over the lobby. */
  get lobbyHeading(): string | undefined {
    return this.current && `${WATCH_TOGETHER} · ${this.current.members.length} here`;
  }

  /** Each member, earliest first, this device's as "You". */
  get lobbyMembers(): {name: string; member: Member}[] {
    return (this.current?.members ?? []).map((member) => ({
      name: named(member, this.o.profileId),
      member,
    }));
  }

  /** "Join Helga", naming the earliest member, while one on this title is open to join. */
  get joinLabel(): string | undefined {
    const first = !this.current && this.invite?.members[0];
    return first ? `Join ${named(first, this.o.profileId)}` : undefined;
  }

  /** Idle: none of the lobby, sync, Join or an invite shows, so More offers Watch Together. */
  get canOpen(): boolean {
    return !this.current && !this.invite;
  }

  /** What a screen draws of the invite, by value. */
  private get offer(): string {
    return `${this.canOpen} ${this.joinLabel}`;
  }

  /** "Helga paused", while another member's pause holds. */
  get pausedNotice(): string | undefined {
    const wt = this.current;
    return wt && !wt.playing && !wt.hold && wt.pausedById !== this.o.profileId && wt.pausedByName
      ? `${wt.pausedByName} paused`
      : undefined;
  }

  /**
   * Lists the title's open ones, taking this device's own as current and
   * another as the invite; whether the server answered.
   */
  async refresh(): Promise<boolean> {
    try {
      const page = await ok(
        this.o.api.GET('/watch-together', {params: {query: {itemId: this.o.itemId}}}),
      );
      const before = this.offer;
      const found = page.items.filter((w) => isOpen(w) && !this.left.has(w.id));
      const mineNow = found.find((w) => inIt(w, this.o.profileId));
      if (mineNow) this.receive(mineNow);
      this.invite = this.current ? undefined : found.find((w) => !inIt(w, this.o.profileId));
      if (this.offer !== before) this.changed();
      return true;
    } catch {
      return false;
    }
  }

  open() {
    return this.act(() => ok(this.o.api.POST('/watch-together', {body: {itemId: this.o.itemId}})));
  }

  join() {
    const invite = this.invite;
    return invite && this.act(() => join(this.o.api, invite.id));
  }

  /** Plays for every member from the shared position; each opens its player. */
  playTogether() {
    const wt = this.current;
    return (
      wt &&
      this.act(() =>
        ok(
          this.o.api.PUT('/watch-together/{watchTogetherId}/state', {
            params: {path: {watchTogetherId: wt.id}, query: {waits: true}},
            body: {playing: true, positionMs: this.sync?.expected() ?? wt.positionMs},
          }),
        ),
      )
    );
  }

  /** Takes this device out; the rest go on, and the last to leave ends it. A failed request still leaves. */
  leave() {
    return this.exit('self');
  }

  /** Ends it for every member, whose players close. */
  endForAll() {
    return this.exit('everyone');
  }

  /**
   * Keeps the lobby current for as long as a screen shows it, details and
   * the player each calling this; returns what to call when it closes. Once
   * the last has closed this device leaves, as Leave does.
   */
  acquire(): () => void {
    this.viewers++;
    this.run();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.viewers > 0) {
        if (this.hidden >= this.viewers) this.halt();
        return;
      }
      setTimeout(() => {
        if (this.viewers > 0) return;
        this.halt();
        this.leave().catch(() => {});
      }, GRACE_MS);
    };
  }

  /** Asks nothing while every screen that shows it is hidden; the function returned resumes, asking at once. */
  pause(): () => void {
    if (++this.hidden >= this.viewers) this.halt();
    let resumed = false;
    return () => {
      if (resumed) return;
      resumed = true;
      this.hidden--;
      this.run();
    };
  }

  /** The player this device shows; it follows the shared state from here on, in place of the poll. */
  attach(port: Port): Sync | undefined {
    const wt = this.current;
    if (!wt) return undefined;
    this.sync?.stop();
    this.halt();
    const sync = new Sync(this.o.api, wt, port, (next) => this.receive(next));
    this.sync = sync;
    sync.start().catch(() => {});
    return sync;
  }

  detach() {
    this.sync?.stop();
    this.sync = undefined;
    this.startRequested = false;
    this.run();
  }

  /** Starts the poll for those who show it, unless one runs, all are hidden or a player's sync reads it. */
  private run() {
    if (this.running || this.hidden >= this.viewers || (this.sync && !this.sync.stopped)) return;
    this.running = true;
    this.poll(++this.generation).catch(() => {});
  }

  /** Stops the poll at once: a loop asleep exits when it wakes, and a held read is dropped. */
  private halt() {
    this.running = false;
    this.generation++;
    this.abort?.abort();
    this.wake?.();
  }

  /**
   * Lists the title at once, and again on each Watch Together event on it and
   * each resync, until this device is in one; then reads it for each change.
   */
  private async poll(generation: number) {
    const on = () => generation === this.generation;
    let stale = true;
    const stop = listen(this.o.api, (events) => {
      const onTitle = events.some((e) => e.kind === 'watch_together' && e.itemId === this.o.itemId);
      if (events.length && !onTitle) return;
      stale = true;
      this.wake?.();
    });
    try {
      while (on()) {
        if (this.current) {
          const version = this.current.version;
          const began = Date.now();
          const answered = await this.read(true);
          if (
            on() &&
            this.current?.version === version &&
            !(answered && Date.now() - began >= 1000)
          )
            await this.sleep(1000);
        } else if (stale) {
          // Cleared before the list, so an event heard while it is asked lists again.
          stale = false;
          if (!(await this.refresh())) {
            stale = true;
            if (on()) await this.sleep(POLL_MS);
          }
        } else await new Promise<void>((resolve) => (this.wake = resolve));
      }
    } finally {
      stop();
    }
  }

  /** The state, held until the next change when asked; whether the server answered. */
  private async read(held: boolean): Promise<boolean> {
    const wt = this.current;
    if (!wt) return false;
    this.abort = new AbortController();
    try {
      const next = await ok(
        this.o.api.GET('/watch-together/{watchTogetherId}', {
          params: {
            path: {watchTogetherId: wt.id},
            query: {...(held && {afterVersion: wt.version}), waits: true},
          },
          signal: this.abort.signal,
        }),
      );
      this.receive(next);
      return true;
    } catch (e) {
      // Gone means ended; any other failure waits for the next poll.
      if (e instanceof ApiError && e.status === 404 && !this.left.has(wt.id)) {
        this.end();
        this.ending = {};
        this.changed();
      }
      return false;
    }
  }

  private async act(request: () => Promise<Together>) {
    try {
      this.receive(await request());
      this.error = undefined;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
    }
    this.changed();
  }

  private async exit(scope: 'self' | 'everyone') {
    const wt = this.current;
    if (!wt) return;
    this.left.add(wt.id);
    this.end();
    this.changed();
    this.sync?.stop();
    await quit(this.o.api, wt.id, scope).catch(() => {});
  }

  /**
   * An answer older than one already applied is dropped, as polls and
   * actions overlap and `version` orders them. So is one for a Watch Together
   * this viewer left while the request was in flight.
   */
  private receive(next: Together) {
    if (this.left.has(next.id)) return;
    const before = this.current;
    if (before?.id === next.id && next.version < before.version) return;
    if (next.status === 'ended') {
      this.end();
      const who = next.endedById === this.o.profileId ? undefined : next.endedByName;
      this.ending = {notice: who ? `${who} ended ${WATCH_TOGETHER}` : undefined};
      return this.changed();
    }
    if (before?.id === next.id) this.heardLeaving(before, next);
    this.current = next;
    this.wake?.();
    this.invite = undefined;
    this.ending = undefined;
    if (next.playing || next.hold) this.start(next);
    else this.startRequested = false;
    this.changed();
  }

  /** A start is heard while no player shows: the one place the player is asked for. */
  private start(wt: Together) {
    if (this.sync || this.startRequested || !this.onStart) return;
    this.startRequested = true;
    this.onStart(wt.hold?.positionMs ?? wt.effectivePositionMs);
  }

  /** Members gone from one that goes on, named for a few seconds. */
  private heardLeaving(before: Together, after: Together) {
    const me = this.o.profileId;
    const gone = before.members.filter(
      (m) =>
        !mine(m, me) &&
        !after.members.some((a) => a.accountId === m.accountId && a.joinedAt === m.joinedAt),
    );
    if (!gone.length) return;
    this.leftNotice = `${listed(gone.map((m) => named(m, me)))} left`;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.leftNotice = undefined;
      this.changed();
    }, NOTICE_MS);
  }

  private end() {
    this.current = undefined;
    this.startRequested = false;
  }

  private changed() {
    this.listeners.forEach((l) => l());
  }
}

/** The model kept under key on a server client, made the first time it is asked for. */
function kept<T>(cache: WeakMap<Api, Map<string, T>>, api: Api, key: string, make: () => T): T {
  let onApi = cache.get(api);
  if (!onApi) cache.set(api, (onApi = new Map()));
  let model = onApi.get(key);
  if (!model) onApi.set(key, (model = make()));
  return model;
}

/** Each server client's one follow of its events, open while one listens. */
const follows = new WeakMap<
  Api,
  {listeners: Set<(events: LiveEvent[]) => void>; stop?: () => void}
>();

/** Hears each batch of the server's events, as `follow` tells them, until the function returned is called. */
function listen(api: Api, listener: (events: LiveEvent[]) => void): () => void {
  const shared = follows.get(api) ?? {listeners: new Set()};
  follows.set(api, shared);
  shared.listeners.add(listener);
  shared.stop ??= followKinds(api, ['watch_together'], {
    onEvents: (events) => shared.listeners.forEach((l) => l(events)),
  });
  return () => {
    if (!shared.listeners.delete(listener) || shared.listeners.size) return;
    shared.stop?.();
    shared.stop = undefined;
  };
}

/** One model per title and profile on a server client, shared by the screens that show it. */
const models = new WeakMap<Api, Map<string, TogetherModel>>();

export function togetherFor(o: TogetherOptions): TogetherModel {
  return kept(models, o.api, `${o.profileId}:${o.itemId}`, () => new TogetherModel(o));
}

/** One banner per profile on a server client, so what was dismissed stays so over every screen. */
const banners = new WeakMap<Api, Map<string, TogetherBannerModel>>();

export function bannerFor(o: {api: Api; profileId: string}): TogetherBannerModel {
  return kept(banners, o.api, o.profileId, () => new TogetherBannerModel(o));
}

/** What the banner says of an open Watch Together this device is not in. */
export class TogetherBannerModel {
  /** The one the banner shows; none hides it. */
  shown: Together | undefined;
  error: string | undefined;
  private open: Together[] = [];
  private dismissed = new Set<string>();
  private listeners = new Set<() => void>();
  private drawn = '';
  /** Lists asked, and the latest whose answer was applied: lists overlap, and an older answer is dropped. */
  private asked = 0;
  private applied = 0;

  constructor(private o: {api: Api; profileId: string}) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** "Helga and Jason are in a Watch Together for Dune." */
  get text(): string | undefined {
    const wt = this.shown;
    if (!wt) return undefined;
    const names = people(wt, this.o.profileId).map((m) => m.name);
    return `${listed(names)} ${names.length === 1 ? 'is' : 'are'} in a ${WATCH_TOGETHER} for ${
      wt.title
    }.`;
  }

  /** Each person once, earliest first; the server names only those this profile may see. */
  get faces(): Member[] {
    return this.shown ? people(this.shown, this.o.profileId) : [];
  }

  /** Lists what the active profile finds now, newest first. */
  async refresh(): Promise<void> {
    const n = ++this.asked;
    let items: Together[];
    try {
      items = (await ok(this.o.api.GET('/watch-together'))).items;
    } catch {
      return;
    }
    if (n < this.applied) return;
    this.applied = n;
    this.open = items;
    this.pick();
  }

  /** Lists now, then again on each Watch Together event and resync, until the function returned is called. */
  follow(): () => void {
    this.refresh();
    return listen(this.o.api, (events) => {
      if (!events.length || events.some((e) => e.kind === 'watch_together')) this.refresh();
    });
  }

  dismiss() {
    if (this.shown) this.dismissed.add(this.shown.id);
    this.pick();
  }

  /** Joins the one shown; the answer says which title's details to open. */
  async join(): Promise<Together | undefined> {
    const wt = this.shown;
    if (!wt) return undefined;
    try {
      const joined = await join(this.o.api, wt.id);
      this.open = this.open.map((w) => (w.id === joined.id ? joined : w));
      this.error = undefined;
      this.pick();
      return joined;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.changed();
      return undefined;
    }
  }

  private pick() {
    this.shown = this.open.find(
      (w) =>
        known(WATCH_TOGETHER_STATUSES, w.status) &&
        isOpen(w) &&
        known(WATCH_TOGETHER_KINDS, w.kind) &&
        !this.dismissed.has(w.id) &&
        !w.members.some((m) => m.thisDevice === true),
    );
    this.changed();
  }

  /** Tells listeners only when what the banner draws changed, by value. */
  private changed() {
    const drawn = JSON.stringify([this.text, this.faces, this.error]);
    if (drawn === this.drawn) return;
    this.drawn = drawn;
    this.listeners.forEach((l) => l());
  }
}
