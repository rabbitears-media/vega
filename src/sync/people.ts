// The replica's people as the active profile may see them. Sync writes each
// table that names a person under a private name; the app reads a view of the
// table's own name that holds only people `account_visible` pairs with the
// active profile, so no query, present or future, reads anyone else. This
// file alone names the private tables, which a unit test holds every other
// source to.
//
// A row naming an unseen person in a `rows` column is left out; an unseen
// person in a `blank` column reads NULL, in a `zero` column the nil id the
// server sends where schema 1 has no NULL. Each view writes through to its
// table by INSTEAD OF triggers that keep a column's hidden value unless the
// write changes it. SQLite has no UPSERT on a view, so a write to one inserts
// and updates apart.
//
// The device's SQLite driver cannot register an SQL function, and a view kept
// in the replica's file cannot read a TEMP table, so the active profile is the
// one row of the replica's ACTIVE table, which every view reads.
import {ID, quote, type Db} from './db';

interface Filter {
  rows?: string[];
  blank?: string[];
  zero?: string[];
  /** A further condition a row meets to show. */
  only?: string;
}

/** Holds the active profile's id in its one row, and no row with none. */
const ACTIVE = 'active_profile';

/** The active profile's id, or NULL with none. */
const active = `(SELECT id FROM ${ACTIVE})`;

/** Who the active profile sees: itself and whom account_visible pairs with it; with no profile active, the household's own profiles. */
const seen = `(SELECT id FROM ${ACTIVE}
    UNION ALL SELECT account_id FROM unfiltered_account_visible WHERE profile_id = ${active}
    UNION ALL SELECT id FROM unfiltered_account WHERE ${active} IS NULL)`;

/** The households of whom the active profile sees. */
const households = `(SELECT household_id FROM unfiltered_household_member WHERE account_id IN ${seen}
    UNION SELECT household_id FROM unfiltered_account WHERE id IN ${seen}
    UNION SELECT household_id FROM unfiltered_account_card WHERE id IN ${seen})`;

/** The nil id, 00000000-0000-7000-8000-000000000000, which schema 1 sends for an owner where it has none. */
export const NIL_ID = "x'00000000000070008000000000000000'";

export const FILTERS: Record<string, Filter> = {
  account: {rows: ['id'], blank: ['created_by', 'modified_by']},
  account_card: {rows: ['id']},
  friend_card: {rows: ['id']},
  account_visible: {rows: ['account_id'], only: `profile_id = ${active}`},
  household: {blank: ['adult_id', 'created_by', 'modified_by'], only: `id IN ${households}`},
  household_member: {rows: ['account_id']},
  adult_link: {rows: ['a_id', 'b_id']},
  friendship: {rows: ['a_id', 'b_id']},
  friend_request: {rows: ['from_id']},
  friend_request_in: {rows: ['from_id', 'to_id']},
  friend_request_decline: {rows: ['account_id']},
  profile_offer: {rows: ['profile_id', 'from_id'], blank: ['to_id', 'created_by', 'modified_by']},
  profile_offer_in: {rows: ['profile_id', 'from_id', 'to_id']},
  profile_offer_decline: {rows: ['account_id']},
  playlist_share: {rows: ['account_id']},
  watch_state: {rows: ['account_id']},
  favorite: {rows: ['account_id']},
  favorite_playlist: {rows: ['account_id']},
  favorite_collection: {rows: ['account_id']},
  playlist_progress: {rows: ['account_id']},
  collection_progress: {rows: ['account_id']},
  home_row: {rows: ['account_id']},
  account_allow: {rows: ['account_id']},
  download: {blank: ['account_id', 'created_by', 'modified_by']},
  playlist: {blank: ['owner_id', 'created_by', 'modified_by'], zero: ['account_id']},
  playlist_entry: {blank: ['created_by', 'modified_by']},
  station: {blank: ['owner_id', 'created_by', 'modified_by'], zero: ['account_id']},
  occasion: {blank: ['created_by', 'modified_by']},
};

/**
 * Shipped views that name a person, each with the filtered views it reads
 * its people from, which the server's views name in place of their tables;
 * so each shows only whom those show.
 */
export const DERIVED: Record<string, string> = {
  membership: 'reads account and household_member',
  playlist_reach: 'reads playlist_share and membership',
  profile_audience: 'reads account',
  profile_home_row: 'reads account and home_row',
  profile_art: 'reads profile_audience',
  profile_collection_art: 'reads profile_audience',
  profile_item: 'reads profile_audience and account_allow',
  profile_item_open: 'reads profile_audience and account_allow',
  profile_playlist: 'reads profile_audience, playlist and playlist_reach',
  profile_station: 'reads profile_audience and station',
};

/** The name sync writes `table` under. */
export const stored = (table: string) => (table in FILTERS ? `unfiltered_${table}` : table);

/** Makes the views show `profile`, or with undefined the household's own profiles. */
export async function show(db: Db, profile: string | undefined) {
  await db.run(`DELETE FROM ${ACTIVE}`);
  if (profile) await db.run(`INSERT INTO ${ACTIVE} VALUES (1, ${ID})`, [profile]);
}

async function tables(db: Db): Promise<Set<string>> {
  const rows = await db.all("SELECT name FROM main.sqlite_schema WHERE type = 'table'");
  return new Set(rows.map((r) => String(r.name)));
}

/**
 * Moves each filtered table that is still a table under its private name,
 * then makes its view and triggers; a replica already moved is left as it is.
 * The server's views name the tables, and keep naming them, so they read the
 * filtered views. True when any moved. For inside a transaction.
 */
export async function install(db: Db): Promise<boolean> {
  await db.run(
    `CREATE TABLE IF NOT EXISTS ${ACTIVE} (one INTEGER PRIMARY KEY CHECK (one = 1), id BLOB NOT NULL)`,
  );
  await unhide(db);
  const held = await tables(db);
  const moving = Object.keys(FILTERS)
    .filter((t) => held.has(t))
    .sort();
  if (!moving.length) return false;
  await db.run('PRAGMA legacy_alter_table = ON');
  try {
    for (const table of moving)
      await db.run(`ALTER TABLE ${quote(table)} RENAME TO ${quote(stored(table))}`);
    for (const table of moving) await view(db, table);
  } finally {
    await db.run('PRAGMA legacy_alter_table = OFF');
  }
  return true;
}

/**
 * Gives a table an earlier build kept as `private_<table>` its own name
 * again. The rename rewrites the server's views to name it as they did, so
 * install then moves it like any other.
 */
async function unhide(db: Db) {
  await db.run('PRAGMA legacy_alter_table = OFF');
  const held = await tables(db);
  for (const table of Object.keys(FILTERS))
    if (held.has(`private_${table}`) && !held.has(table))
      await db.run(`ALTER TABLE ${quote(`private_${table}`)} RENAME TO ${quote(table)}`);
}

async function view(db: Db, table: string) {
  const filter = FILTERS[table];
  const raw = quote(stored(table));
  const columns = (
    await db.all("SELECT name, pk FROM pragma_table_info(?, 'main') ORDER BY cid", [stored(table)])
  ).map((r) => ({name: String(r.name), pk: Number(r.pk)}));
  const names = columns.map((c) => c.name);
  const key = columns
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => quote(c.name));
  const shown = names.map((name) => {
    const q = quote(name);
    if (filter.blank?.includes(name)) return `CASE WHEN ${q} IN ${seen} THEN ${q} END AS ${q}`;
    if (filter.zero?.includes(name))
      return `CASE WHEN ${q} IN ${seen} THEN ${q} ELSE ${NIL_ID} END AS ${q}`;
    return q;
  });
  const conditions = [
    ...(filter.rows ?? [])
      .filter((c) => names.includes(c))
      .map((c) => `(${quote(c)} IS NULL OR ${quote(c)} IN ${seen})`),
    ...(filter.only ? [filter.only] : []),
  ];
  const all = names.map(quote);
  const matchesOld = key.map((c) => `${c} = OLD.${c}`).join(' AND ');
  const kept = all.map((c) => `${c} = CASE WHEN NEW.${c} IS OLD.${c} THEN ${c} ELSE NEW.${c} END`);
  const name = quote(table);
  await db.run(
    `CREATE VIEW ${name} AS SELECT ${shown.join(', ')} FROM ${raw}` +
      (conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''),
  );
  await db.run(
    `CREATE TRIGGER ${quote(`${table}_insert`)} INSTEAD OF INSERT ON ${name} BEGIN ` +
      `INSERT INTO ${raw} (${all.join(', ')}) VALUES (${all
        .map((c) => `NEW.${c}`)
        .join(', ')}); END`,
  );
  await db.run(
    `CREATE TRIGGER ${quote(`${table}_update`)} INSTEAD OF UPDATE ON ${name} BEGIN ` +
      `UPDATE ${raw} SET ${kept.join(', ')} WHERE ${matchesOld}; END`,
  );
  await db.run(
    `CREATE TRIGGER ${quote(`${table}_delete`)} INSTEAD OF DELETE ON ${name} BEGIN ` +
      `DELETE FROM ${raw} WHERE ${matchesOld}; END`,
  );
}
