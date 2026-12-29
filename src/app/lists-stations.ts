// Stations as the replica schedules them: what is on and what follows, read
// for the profile at an instant the way the server answers it, and the tuner
// that keeps a tuned-in station current. Playback itself is the player's.
import type {Api, Schemas} from '@rabbit-ears/core';
import {
  tuneIn,
  untilMs,
  type OnAir,
  type Program,
  type Station,
  type Tuned,
} from '@rabbit-ears/core/stations';
import {ID, uuid} from '../sync/db';
import type {Replica} from '../sync/replica';
import {PLAYLIST_KINDS, known} from './known';
import {TITLE_COLUMNS, WITH_ME, seen, type PlaylistKind} from './lists';
import {wallClock} from './zone';

type Item = Schemas['Item'];
type Weekday = Schemas['Weekday'];

/** station_day numbers days as Go's time.Weekday does. */
const WEEKDAYS: Weekday[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

const NIL = '00000000-0000-7000-8000-000000000000';
const ME = '(SELECT id FROM me)';
const iso = (ms: unknown) => new Date(Number(ms)).toISOString();
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Whether the schedule is open at `now`: inside a window of its days and
 * ranges, where no days is every day, no ranges all day, and a range ending at
 * or before its start runs past midnight from the day it starts on. Days and
 * ranges are on the wall clock of `zone`, the server's (Health.timeZone); the
 * device's own when none is given.
 */
export function isOpen(
  days: number[],
  times: {from: number; to: number}[],
  now: Date,
  zone?: string,
): boolean {
  if (!days.length && !times.length) return true;
  const ranges = times.length ? times : [{from: 0, to: 0}];
  const {day, minute} = wallClock(now, zone);
  for (const offset of [-1, 0]) {
    if (days.length && !days.includes((day + 7 + offset) % 7)) continue;
    // Minutes since midnight of the day the window starts on.
    const since = minute - offset * 1440;
    for (const r of ranges) {
      const end = r.to <= r.from ? r.to + 1440 : r.to;
      if (r.from <= since && since < end) return true;
    }
  }
  return false;
}

/** A title as an API item, with only what a station's lines and art read. */
function itemOf(r: Record<string, unknown>, id: string, kind: string, title: string): Item {
  return {
    id,
    libraryId: NIL,
    kind,
    parsedTitle: title,
    metadata: {title},
    seasonNumber: r.season ?? undefined,
    episodeNumber: r.episode ?? undefined,
    ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
    ...(r.backdrop_url !== null && {backdropUrl: String(r.backdrop_url)}),
  } as unknown as Item;
}

/** The station's programs the profile may see that `condition` keeps, in its order. */
async function programs(
  replica: Replica,
  profileId: string,
  stationId: string,
  condition: string,
  args: (string | number)[],
): Promise<Program[]> {
  const rows = await replica.read((db) =>
    db.all(
      `${WITH_ME}
       SELECT ${uuid('sp.item_id')} AS item_id, ${uuid('sp.edition_id')} AS edition_id,
         sp.starts_at, sp.ends_at, ${TITLE_COLUMNS},
         ${uuid('sh.id')} AS show_id,
         (SELECT a.poster_url FROM profile_art a WHERE a.account_id = ${ME} AND a.item_id = i.id) AS poster_url,
         (SELECT a.backdrop_url FROM profile_art a WHERE a.account_id = ${ME} AND a.item_id = i.id) AS backdrop_url,
         (SELECT CASE WHEN COALESCE(e.tag, '') = '' THEN NULL ELSE e.tag END FROM edition e
            WHERE e.id = sp.edition_id AND (SELECT COUNT(*) FROM edition x WHERE x.item_id = i.id) > 1) AS edition_name
       FROM station_program sp
       JOIN item i ON i.id = sp.item_id
       LEFT JOIN shown_metadata m ON m.item_id = i.id
       LEFT JOIN item sh ON i.kind IN ('season', 'episode') AND sh.id =
         CASE WHEN i.kind = 'season' THEN i.parent_id
              ELSE COALESCE((SELECT p.parent_id FROM item p WHERE p.id = i.parent_id AND p.kind = 'season'), i.parent_id) END
       WHERE sp.station_id = unhex(?, '-') AND ${seen('sp.item_id')} AND ${condition}`,
      [profileId, stationId, ...args],
    ),
  );
  return rows.map((r) => {
    const starts = Number(r.starts_at);
    const ends = Number(r.ends_at);
    const kind = String(r.kind);
    const id = String(r.item_id);
    const base = {
      itemId: id,
      editionId: String(r.edition_id),
      ...(r.edition_name !== null && {editionName: String(r.edition_name)}),
      kind,
      startsAt: iso(starts),
      endsAt: iso(ends),
      durationMs: ends - starts,
    };
    if (kind === 'song')
      return {
        ...base,
        song: {
          id,
          title: String(r.title ?? ''),
          artistName: String(r.artist_name ?? ''),
          albumTitle: String(r.album_title ?? ''),
          durationMs: ends - starts,
          ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
        },
      } as unknown as Program;
    if (kind === 'video')
      return {
        ...base,
        video: {
          id,
          title: String(r.title ?? ''),
          ...(r.poster_url !== null && {posterUrl: String(r.poster_url)}),
        },
      } as unknown as Program;
    return {
      ...base,
      item: itemOf(r, id, kind, String(r.title ?? '')),
      ...(r.show_id !== null && {
        show: itemOf({}, String(r.show_id), 'show', String(r.show_title ?? '')),
      }),
    } as unknown as Program;
  });
}

async function readOnAir(
  replica: Replica,
  profileId: string,
  stationId: string,
  open: boolean,
  now: number,
): Promise<OnAir> {
  const [on] = await programs(
    replica,
    profileId,
    stationId,
    'sp.starts_at <= ? AND sp.ends_at > ? ORDER BY sp.starts_at DESC LIMIT 1',
    [now, now],
  );
  const upNext = await programs(
    replica,
    profileId,
    stationId,
    'sp.starts_at > ? ORDER BY sp.starts_at LIMIT 10',
    [now],
  );
  return {
    status: on ? 'on_air' : open ? 'between_programs' : 'off_schedule',
    ...(on && {now: on, positionMs: now - Date.parse(on.startsAt)}),
    ...(upNext[0] && {next: upNext[0]}),
    upNext,
  };
}

/**
 * The stations the profile may see, by name, of one kind or any, or the one
 * `stationId`, each with what is on at `now`, their days and hours read in
 * `zone`, the server's.
 */
export async function readStations(
  replica: Replica,
  profileId: string,
  o: {kind?: PlaylistKind; stationId?: string; now?: Date; zone?: string} = {},
): Promise<Station[]> {
  const now = o.now ?? new Date();
  const rows = await replica.read(async (db) => {
    const stations = await db.all(
      `${WITH_ME}
       SELECT ${uuid('s.id')} AS id, ${uuid('s.playlist_id')} AS playlist_id, p.kind, s.name,
         s.owner_id = ${ME} AS mine, s.shuffled, s.visibility, s.timing, s.rating,
         s.created_at, s.modified_at,
         EXISTS (SELECT 1 FROM smart_list l WHERE l.playlist_id = s.playlist_id) AS smart,
         (SELECT ${uuid('c.id')} FROM cover c WHERE c.station_id = s.id AND (c.item_id IS NULL
            OR EXISTS (SELECT 1 FROM playlist_entry e WHERE e.playlist_id = s.playlist_id AND e.item_id = c.item_id)
              AND ${seen('c.item_id')})) AS cover_id
       FROM station s JOIN playlist p ON p.id = s.playlist_id
       WHERE s.id IN (SELECT station_id FROM profile_station WHERE account_id = ${ME})
         AND (? IS NULL OR s.id = unhex(?, '-')) AND (? IS NULL OR p.kind = ?)
       ORDER BY s.name COLLATE NOCASE, s.id`,
      [profileId, o.stationId ?? null, o.stationId ?? null, o.kind ?? null, o.kind ?? null],
    );
    return Promise.all(
      stations.map(async (s) => ({
        s,
        days: await db.all(
          `SELECT weekday FROM station_day WHERE station_id = ${ID} ORDER BY weekday`,
          [String(s.id)],
        ),
        times: await db.all(
          `SELECT ${uuid('id')} AS id, from_minute, to_minute FROM station_time
           WHERE station_id = ${ID} ORDER BY from_minute, to_minute, id`,
          [String(s.id)],
        ),
      })),
    );
  });
  // A station of a playlist kind a newer server adds is one this build can't tune in.
  const shown = rows.filter(({s}) => known(PLAYLIST_KINDS, s.kind));
  return Promise.all(
    shown.map(async ({s, days, times}): Promise<Station> => {
      const open = isOpen(
        days.map((d) => Number(d.weekday)),
        times.map((t) => ({from: Number(t.from_minute), to: Number(t.to_minute)})),
        now,
        o.zone,
      );
      return {
        id: String(s.id),
        name: String(s.name),
        kind: s.kind as PlaylistKind,
        smart: Number(s.smart) === 1,
        mine: Number(s.mine) === 1,
        ownerId: NIL,
        householdId: NIL,
        playlistId: String(s.playlist_id),
        order: Number(s.shuffled) === 1 ? 'random' : 'playlist',
        visibility: s.visibility as Station['visibility'],
        timing: s.timing as Station['timing'],
        days: days.flatMap((d) => WEEKDAYS[Number(d.weekday)] ?? []),
        times: times.map((t) => ({
          id: String(t.id),
          from: clock(Number(t.from_minute)),
          to: clock(Number(t.to_minute)),
        })),
        ...(s.rating && {rating: String(s.rating)}),
        onAir: await readOnAir(replica, profileId, String(s.id), open, now.getTime()),
        ...(s.cover_id !== null && {
          imageUrl: `/api/v2/stations/${s.id}/image?v=${s.cover_id}`,
        }),
        createdAt: iso(s.created_at),
        modifiedAt: iso(s.modified_at),
      };
    }),
  );
}

/** What the tune screen shows and the player starts from. */
export type Tuning = Tuned<Schemas['StationPlayback'] | undefined>;

/**
 * The player's way to start a station's live stream, set when playback
 * exists: it alone holds the device's capability snapshot. Unset, the tuning
 * is read from the schedule and the player starts the session itself.
 */
export const stationSeam: {
  begin?: (api: Api, station: Station) => Promise<Schemas['StationPlayback']>;
} = {};

let handed: {stationId: string; tuning: Tuning} | undefined;

/** Leaves what the tune screen found for the player, which takes it once. */
export const handOff = (stationId: string, tuning: Tuning) => {
  handed = {stationId, tuning};
};

export function takeHandoff(stationId: string): Tuning | undefined {
  const mine = handed?.stationId === stationId ? handed.tuning : undefined;
  handed = undefined;
  return mine;
}

export interface TunerOptions {
  api: Api;
  replica: Replica;
  profileId: string;
  station: Station;
  /** The server's time zone, in which the station's days and hours are read. */
  zone?: string;
  now?: () => Date;
}

export class StationTuner {
  /** The station with what is on, as of the last read. */
  station: Station;

  constructor(private o: TunerOptions) {
    this.station = o.station;
  }

  /** Reads the station again from the replica; false when it is gone or hidden. */
  async read(): Promise<boolean> {
    const [fresh] = await readStations(this.o.replica, this.o.profileId, {
      stationId: this.station.id,
      zone: this.o.zone,
      now: (this.o.now ?? (() => new Date()))(),
    });
    if (fresh) this.station = fresh;
    return !!fresh;
  }

  /**
   * Tunes in. With the player's seam the server starts a session and answers
   * what is on, its clock learned for the timing; without it, or when the
   * server cannot be asked, the schedule answers.
   */
  async tune(): Promise<Tuning> {
    const begin = stationSeam.begin;
    if (begin) {
      const tuned = await tuneIn(this.o.api, this.station.id, () =>
        begin(this.o.api, this.station),
      );
      this.station = {...this.station, onAir: tuned.onAir};
      return tuned;
    }
    await this.read();
    const {onAir} = this.station;
    return onAir.status === 'on_air'
      ? {state: 'on_air', session: undefined, onAir}
      : {
          state: onAir.status,
          onAir,
          ...(onAir.next && {resumesAt: onAir.next.startsAt}),
        };
  }

  /** Milliseconds to the next change of what is on, never under a second; undefined when none is scheduled. */
  wakeIn(): number | undefined {
    const {now, next} = this.station.onAir;
    return untilMs(now?.endsAt ?? next?.startsAt, this.o.now?.().getTime());
  }
}
