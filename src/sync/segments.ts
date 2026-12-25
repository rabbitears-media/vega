// What a snapshot of a server before 0.60.0 lacks for Skip Intro and Skip
// Credits: the profile's intro_skip and credits_skip, which read as button
// when null, and media_segment, empty as a server with the setting off sends
// it. Made before the people views, so account's view shows the columns.
import type {Db} from './db';

async function columns(db: Db, table: string): Promise<Set<string>> {
  const rows = await db.all("SELECT name FROM pragma_table_info(?, 'main')", [table]);
  return new Set(rows.map((r) => String(r.name)));
}

/**
 * For a snapshot not yet given its people views. A replica whose account
 * view was made without the columns is left as it is; the shipped schema
 * check drops it for a fresh snapshot.
 */
export async function install(db: Db) {
  const account = await columns(db, 'account');
  const [table] = await db.all(
    "SELECT type FROM main.sqlite_schema WHERE name = 'account' AND type = 'table'",
  );
  if (table)
    for (const c of ['intro_skip', 'credits_skip'])
      if (!account.has(c)) await db.run(`ALTER TABLE main.account ADD COLUMN ${c} TEXT`);
  if (!(await columns(db, 'media_segment')).size)
    await db.run(
      'CREATE TABLE main.media_segment (id BLOB, media_file_id BLOB, kind TEXT, ' +
        'start_ms INTEGER, end_ms INTEGER, source TEXT, PRIMARY KEY (id))',
    );
}
