// What each item shows under the server's metadata settings. A server that
// syncs the shown_* tables keeps them current; an older one ships only the
// views that compute the same rows, so a replica of its snapshot gets views
// of the tables' names over those, and every read runs unchanged.
//
// Such a replica takes no change to a shown_* table: a server that begins
// syncing them sends only the rows it changes since, so the replica is
// replaced by a snapshot that holds them whole.
import type {Db} from './db';

/** Each shown_* table, as the view an older server ships gives its rows. */
const STAND_INS: Record<string, {from: string; select: string}> = {
  shown_metadata: {
    from: 'item_shown',
    select:
      'item_id, provider, provider_id, status, title, overview, release_date, runtime_minutes, ' +
      'content_rating, poster_path, backdrop_path, external_id, poster_from, backdrop_from',
  },
  shown_genre: {from: 'item_genre_shown', select: 'item_id, genre_id'},
  shown_credit: {from: 'credit_shown', select: 'id AS credit_id'},
  shown_keyword: {from: 'item_keyword_shown', select: 'item_id, keyword_id'},
};

async function held(db: Db): Promise<Map<string, string>> {
  const rows = await db.all(
    "SELECT name, type FROM main.sqlite_schema WHERE type IN ('table', 'view')",
  );
  return new Map(rows.map((r) => [String(r.name), String(r.type)]));
}

/** Makes a view for each shown_* table the replica lacks, over the view an older server ships. */
export async function install(db: Db) {
  const names = await held(db);
  for (const [table, {from, select}] of Object.entries(STAND_INS))
    if (!names.has(table) && names.get(from) === 'view')
      await db.run(`CREATE VIEW main.${table} AS SELECT ${select} FROM main.${from}`);
}

/** Whether any of tables is a shown_* table this replica holds only as a view. */
export async function standsIn(db: Db, tables: string[]): Promise<boolean> {
  const named = tables.filter((t) => t in STAND_INS);
  if (!named.length) return false;
  const names = await held(db);
  return named.some((t) => names.get(t) === 'view');
}
