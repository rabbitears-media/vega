// The replica's Folder over node:sqlite and the file system, for unit tests.
// Like the device's driver it refuses BLOBs both ways, so a query that reads
// an id without uuid() fails here as it would garble there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {DatabaseSync as Sync} from 'node:sqlite';
import type {Db, Folder, Row, Value} from '../../src/sync/db';

// Jest's module registry strips the node: prefix and then finds no `sqlite`.
const {DatabaseSync} = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');

function plain(row: Record<string, unknown>): Row {
  for (const [k, v] of Object.entries(row))
    if (v instanceof Uint8Array) throw new Error(`BLOB column ${k} read without uuid()`);
  return row as Row;
}

function bind(args: Value[] = []) {
  for (const a of args)
    if (a !== null && typeof a !== 'string' && typeof a !== 'number')
      throw new Error(`Cannot bind ${typeof a}`);
  return args;
}

export function nodeDb(file: string): Db {
  const db: Sync = new DatabaseSync(file);
  return {
    all: async (sql, args) =>
      db
        .prepare(sql)
        .all(...bind(args))
        .map((r) => plain(r as Record<string, unknown>)),
    run: async (sql, args) => Number(db.prepare(sql).run(...bind(args)).changes),
    runEach: async (sql, rows) => {
      const s = db.prepare(sql);
      return rows.map((r) => Number(s.run(...bind(r)).changes));
    },
    close: async () => {
      if (db.isOpen) db.close();
    },
  };
}

export function nodeFolder(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replica-'))): Folder & {
  dir: string;
} {
  fs.mkdirSync(dir, {recursive: true});
  const at = (name: string) => path.join(dir, name);
  return {
    dir,
    open: async (name) => nodeDb(at(name)),
    path: at,
    list: async () => fs.readdirSync(dir),
    exists: async (name) => fs.existsSync(at(name)),
    read: async (name) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), 'utf8') : undefined),
    write: async (name, text) => fs.writeFileSync(at(name), text),
    move: async (from, to) => fs.renameSync(at(from), at(to)),
    remove: async (name) => fs.rmSync(at(name), {force: true}),
    download: async (url, name, headers) => {
      const res = await fetch(url, {headers});
      if (res.ok) fs.writeFileSync(at(name), Buffer.from(await res.arrayBuffer()));
      return res.status;
    },
  };
}
