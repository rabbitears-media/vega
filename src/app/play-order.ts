// A playlist's play order, as the server plays it: a movie, episode, song or
// video stands for itself; a show, season, album or artist for its episodes
// or songs as they are now; a channel for its videos by publish date, oldest
// first; a collection for its movies by release date, an undated one last. A
// title's row plays the edition its entry names, else the default, and a
// container's rows each member's default; a row whose edition has no file
// left is not played.
import {defaultEdition} from './watch';

/**
 * The rows of entries e (id, rank, item_id, collection_id, edition_id): k1
 * to k8 order the rows within one entry and mean something different in each
 * branch. An artist's songs are those on its albums and those it performs on
 * other albums. CROSS JOIN holds SQLite to reaching items from the entries,
 * and the unary + keeps it from reaching an artist's songs through every song.
 */
const ROWS = `SELECT e.id AS entry_id, e.rank AS pos, i.id AS item_id,
    COALESCE(e.edition_id, ${defaultEdition('i.id')}) AS edition_id,
    0 AS k1, 0 AS k2, '' AS k3, 0 AS k4, 0 AS k5, 0 AS k6, 0 AS k7, '' AS k8
  FROM e CROSS JOIN item i ON i.id = e.item_id WHERE i.kind IN ('movie','episode','song','video')
  UNION ALL
  SELECT e.id, e.rank, v.id, ${defaultEdition('v.id')}, yv.published_at IS NULL,
    COALESCE(yv.published_at, 0), '', v.added_at, 0, 0, 0, ''
  FROM e CROSS JOIN item v ON v.parent_id = e.item_id AND v.kind = 'video'
    LEFT JOIN item_metadata yv ON yv.item_id = v.id
  UNION ALL
  SELECT e.id, e.rank, ep.id, ${defaultEdition('ep.id')}, COALESCE(se.season_number, 0) = 0,
    se.season_number, '', se.id, 0, 0, ep.episode_number, ''
  FROM e CROSS JOIN item se ON se.parent_id = e.item_id AND se.kind = 'season'
    CROSS JOIN item ep ON ep.parent_id = se.id AND ep.kind = 'episode'
  UNION ALL
  SELECT e.id, e.rank, ep.id, ${defaultEdition('ep.id')}, 0, 0, '', 0, 0, 0, ep.episode_number, ''
  FROM e CROSS JOIN item ep ON ep.parent_id = e.item_id AND ep.kind = 'episode'
  UNION ALL
  SELECT e.id, e.rank, s.id, ${defaultEdition('s.id')}, 0, 0, '', 0, COALESCE(s.disc_number, 1),
    s.track_number IS NULL, s.track_number, COALESCE(s.sort_title, s.parsed_title)
  FROM e CROSS JOIN item s ON s.parent_id = e.item_id AND s.kind = 'song'
  UNION ALL
  SELECT e.id, e.rank, s.id, ${defaultEdition('s.id')}, al.parsed_year IS NULL, -al.parsed_year,
    COALESCE(al.sort_title, al.parsed_title), al.id, COALESCE(s.disc_number, 1),
    s.track_number IS NULL, s.track_number, COALESCE(s.sort_title, s.parsed_title)
  FROM e CROSS JOIN item al ON al.parent_id = e.item_id AND al.kind = 'album'
    CROSS JOIN item s ON s.parent_id = al.id AND s.kind = 'song'
  UNION ALL
  SELECT e.id, e.rank, s.id, ${defaultEdition('s.id')}, al.parsed_year IS NULL, -al.parsed_year,
    COALESCE(al.sort_title, al.parsed_title), al.id, COALESCE(s.disc_number, 1),
    s.track_number IS NULL, s.track_number, COALESCE(s.sort_title, s.parsed_title)
  FROM e CROSS JOIN item s ON s.artist_id = e.item_id AND +s.kind = 'song'
    CROSS JOIN item al ON al.id = s.parent_id AND al.parent_id != e.item_id
  UNION ALL
  SELECT e.id, e.rank, item.id, ${defaultEdition('item.id')}, 0, 0,
    COALESCE(COALESCE((SELECT md.release_date FROM shown_metadata md WHERE md.item_id = item.id),
      CAST(item.parsed_year AS TEXT)), '~'), 0, 0, 0, 0, item.sort_title
  FROM e CROSS JOIN collection_movie cm ON cm.collection_id = e.collection_id
    CROSS JOIN item ON item.id = cm.item_id`;

/** Row x's edition's runtime, else that of its largest file. */
const RUNTIME = `(SELECT COALESCE(re.runtime_ms, (SELECT f.duration_ms FROM edition_file rf
    JOIN media_file f ON f.id = rf.media_file_id WHERE rf.edition_id = re.id
    ORDER BY f.size_bytes DESC, f.id LIMIT 1)) FROM edition re WHERE re.id = x.edition_id)`;

/**
 * The play order of the playlist whose id is the SQL `playlist`, for a FROM
 * clause: its rows' playlist_id, seq from 0, entry_id, item_id, edition_id
 * (NULL for a title with no edition) and runtime_ms, to everyone; joined to
 * profile_item it is the order a profile reads, seq numbering it before that.
 */
export const playOrder = (playlist: string) => `(WITH e AS (
    SELECT id, rank, item_id, collection_id, edition_id FROM playlist_entry WHERE playlist_id = ${playlist}
  ), x AS (${ROWS})
  SELECT pe.playlist_id, ROW_NUMBER() OVER (PARTITION BY pe.playlist_id ORDER BY x.pos, x.entry_id,
      x.k1, x.k2, x.k3 COLLATE NOCASE, x.k4, x.k5, x.k6, x.k7, x.k8 COLLATE NOCASE, x.item_id) - 1 AS seq,
    x.entry_id, x.item_id, x.edition_id, ${RUNTIME} AS runtime_ms
  FROM x CROSS JOIN playlist_entry pe ON pe.id = x.entry_id
  WHERE x.edition_id IS NULL OR EXISTS (SELECT 1 FROM edition_file vf WHERE vf.edition_id = x.edition_id))`;
