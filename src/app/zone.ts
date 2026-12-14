// The calendar in a named IANA time zone, without Intl: Vega's Hermes documents
// Intl.DateTimeFormat only with timeZone 'UTC', so the zone rules come from
// moment-timezone's bundled tz data instead.
import moment from 'moment-timezone';

/** Where an instant falls on the clock in a zone: its weekday (0 is Sunday) and minute of the day. */
export interface Wall {
  day: number;
  minute: number;
}

/**
 * The wall clock at `at` in `zone`, an IANA name; the device's own when the
 * name is absent or unknown, as the server then has no zone to name.
 */
export function wallClock(at: Date, zone?: string): Wall {
  const z = zone ? moment.tz.zone(zone) : null;
  // moment-timezone's offsets are minutes west of UTC.
  const shifted = z ? new Date(at.getTime() - z.utcOffset(at.getTime()) * 60_000) : undefined;
  if (shifted)
    return {day: shifted.getUTCDay(), minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes()};
  return {day: at.getDay(), minute: at.getHours() * 60 + at.getMinutes()};
}
