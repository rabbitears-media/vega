// The replica's Folder on the device: expo-sqlite, which keeps every database
// under the documents directory's SQLite/, and expo-file-system beside it.
import * as FileSystem from '@amazon-devices/expo-file-system';
import {openDatabase} from '@amazon-devices/expo-sqlite';
import type {Db, Folder, Row, Value} from '../sync/db';

type Result = {rows: Row[]; rowsAffected: number} | {error: Error};

function expoDb(name: string): Db {
  const db = openDatabase(name);
  const exec = async (queries: {sql: string; args: Value[]}[]) => {
    const results = (await db.execAsync(queries, false)) as Result[];
    for (const r of results) if ('error' in r) throw r.error;
    return results as {rows: Row[]; rowsAffected: number}[];
  };
  return {
    all: async (sql, args = []) => (await exec([{sql, args}]))[0].rows,
    run: async (sql, args = []) => (await exec([{sql, args}]))[0].rowsAffected,
    runEach: async (sql, rows) =>
      rows.length ? (await exec(rows.map((args) => ({sql, args})))).map((r) => r.rowsAffected) : [],
    close: () => db.closeAsync(),
  };
}

export function deviceFolder(): Folder {
  const dir = `${FileSystem.documentDirectory}SQLite/`;
  const uri = (name: string) => dir + name;
  let made: Promise<void> | undefined;
  const ready = () =>
    (made ??= FileSystem.makeDirectoryAsync(dir, {intermediates: true}).catch(() => {}));
  return {
    open: async (name) => {
      await ready();
      return expoDb(name);
    },
    path: (name) => uri(name).replace(/^file:\/\//, ''),
    list: async () => {
      await ready();
      return FileSystem.readDirectoryAsync(dir);
    },
    exists: async (name) => (await FileSystem.getInfoAsync(uri(name))).exists,
    read: async (name) =>
      (await FileSystem.getInfoAsync(uri(name))).exists
        ? FileSystem.readAsStringAsync(uri(name))
        : undefined,
    write: async (name, text) => {
      await ready();
      await FileSystem.writeAsStringAsync(uri(name), text);
    },
    move: (from, to) => FileSystem.moveAsync({from: uri(from), to: uri(to)}),
    remove: (name) => FileSystem.deleteAsync(uri(name), {idempotent: true}),
    download: async (url, name, headers) => {
      await ready();
      return (await FileSystem.downloadAsync(url, uri(name), {headers})).status;
    },
  };
}
