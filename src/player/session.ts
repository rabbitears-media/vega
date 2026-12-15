// One playback session against the server: starts it with the device's
// snapshot, reports position and throughput, sends the viewer's track and
// quality picks, and walks the plan when the player fails.
import {ApiError, ok, type Api, type Schemas} from '@rabbit-ears/core';
import type {Stream} from '@rabbit-ears/core/quality';
import type {Snapshot} from './capabilities';

type Update = Schemas['PlaybackUpdate'];

interface Common {
  snapshot: (q?: {auto: boolean; maxBitrate?: number}) => Promise<Snapshot>;
  audioTrackId?: string;
  subtitleTrackId?: string;
}
export interface ItemStart extends Common {
  profileId: string;
  itemId: string;
  /** Absent plays the default edition. */
  editionId?: string;
  /** Absent resumes from the profile's watch state. */
  positionMs?: number;
  playlistId?: string;
  index?: number;
  collectionId?: string;
}
/** Tunes in: the server picks the program and the live position. */
export interface StationStart extends Common {
  stationId: string;
}
export type Start = ItemStart | StationStart;

const whole = (ms: number) => Math.max(0, Math.round(ms));

export class PlaybackSession {
  stream!: Stream;
  /** What a station has on, from tuning in. */
  onAir?: Schemas['StationOnAir'];
  // Set by starting again after the server ended the session; an answer from the new one clears it.
  private again = false;

  constructor(private api: Api, readonly start: Start) {}

  get station(): boolean {
    return 'stationId' in this.start;
  }

  async begin(positionMs?: number): Promise<Stream> {
    const o = this.start;
    if ('stationId' in o) {
      const t = await ok(
        this.api.POST('/stations/{stationId}/playback', {
          params: {path: {stationId: o.stationId}},
          body: {
            audioTrackId: o.audioTrackId,
            subtitleTrackId: o.subtitleTrackId,
            snapshot: await o.snapshot(),
            live: true,
          },
        }),
      );
      this.onAir = t.onAir;
      this.stream = t.stream;
    } else
      this.stream = await ok(
        this.api.POST('/playback/sessions', {
          body: {
            profileId: o.profileId,
            itemId: o.itemId,
            editionId: o.editionId,
            audioTrackId: o.audioTrackId,
            subtitleTrackId: o.subtitleTrackId,
            positionMs: positionMs ?? o.positionMs,
            playlistId: o.playlistId,
            index: o.playlistId || o.collectionId ? o.index : undefined,
            collectionId: o.collectionId,
            snapshot: await o.snapshot(),
          },
        }),
      );
    return this.stream;
  }

  /** Takes a station session another screen started, as if begin had answered it. */
  adopt(t: Schemas['StationPlayback']) {
    this.stream = t.stream;
    this.onAir = t.onAir;
    return {stream: t.stream, onAir: t.onAir};
  }

  private get path() {
    return {params: {path: {sessionId: this.stream.sessionId}}};
  }

  private take(u: Update): Update {
    this.stream = u.stream;
    return u;
  }

  /** Recorded before any change, so a restart resumes exactly here; answers the HTTP status. */
  async position(positionMs: number, paused = false): Promise<number> {
    const {response} = await this.api.PUT('/playback/sessions/{sessionId}/position', {
      ...this.path,
      body: {positionMs: whole(positionMs), paused},
    });
    if (response.ok) this.again = false;
    return response.status;
  }

  /** The report of playing again: a 404 says the server ended the session, so a new one starts at positionMs. */
  async resumed(positionMs: number): Promise<Update | undefined> {
    if ((await this.position(positionMs)) !== 404) return undefined;
    return {action: 'restart', stream: await this.begin(whole(positionMs))};
  }

  /** The viewer picked a quality: the network group saying so. */
  async network(network: Schemas['NetworkPathCapabilities'], positionMs: number) {
    await this.position(positionMs);
    return this.take(
      await ok(
        this.api.PUT('/playback/sessions/{sessionId}/network', {...this.path, body: network}),
      ),
    );
  }

  /** The pick replaces the session's whole selection, and a session started again keeps it. */
  async tracks(sel: Schemas['TrackSelection'], positionMs: number) {
    this.start.audioTrackId = sel.audioTrackId;
    this.start.subtitleTrackId = sel.subtitleTrackId;
    await this.position(positionMs);
    return this.take(
      await ok(this.api.PUT('/playback/sessions/{sessionId}/tracks', {...this.path, body: sel})),
    );
  }

  /** The ten-second report, which carries the position; restart when Auto fell to its floor. */
  async throughput(t: Schemas['ThroughputTelemetry']) {
    return this.take(
      await ok(this.api.PUT('/playback/sessions/{sessionId}/throughput', {...this.path, body: t})),
    );
  }

  async stalled(positionMs: number) {
    await this.event({kind: 'stall', positionMs: whole(positionMs)});
  }

  /** A Watch together sync jump, for the server's log and its stall grace. */
  async syncJumped(positionMs: number, driftMs: number) {
    await this.event({
      kind: 'sync_jump',
      positionMs: whole(positionMs),
      driftMs: Math.round(driftMs),
    });
  }

  private event(body: Schemas['PlaybackEvent']) {
    return ok(this.api.POST('/playback/sessions/{sessionId}/events', {...this.path, body}));
  }

  /**
   * The player failed: the server marks the entry bad and answers the next;
   * undefined when the plan has none left. A session the server ended starts
   * again at positionMs, once until the new one answers.
   */
  async failed(positionMs: number, reason: string): Promise<Update | undefined> {
    try {
      return this.take(
        await this.event({
          kind: 'client_failure',
          positionMs: whole(positionMs),
          reason: reason.slice(0, 500),
        }),
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return undefined;
      if (!(e instanceof ApiError) || e.status !== 404 || this.again) throw e;
      this.again = true;
      return {action: 'restart', stream: await this.begin(whole(positionMs))};
    }
  }

  async end(positionMs?: number) {
    if (!this.stream) return;
    const query = positionMs === undefined ? {} : {positionMs: whole(positionMs)};
    await this.api.DELETE('/playback/sessions/{sessionId}', {
      params: {path: {sessionId: this.stream.sessionId}, query},
    });
  }
}
