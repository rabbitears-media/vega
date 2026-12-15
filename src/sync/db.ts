// The seam between the replica and SQLite: the device's expo-sqlite in the
// app, node:sqlite in the unit tests. No BLOB ever crosses it, because the
// device's driver returns BLOBs garbled and cannot bind them: an id column is
// read through uuid() and bound through ID.

import type {ServerUrl} from '@rabbit-ears/core';

export type Value = string | number | null;
export type Row = Record<string, Value>;

export interface Db {
  all(sql: string, args?: Value[]): Promise<Row[]>;
  /** The rows the statement changed; one an upsert left as it was is not counted. */
  run(sql: string, args?: Value[]): Promise<number>;
  /** sql once for each of rows, in one trip to the driver; the rows each changed. */
  runEach(sql: string, rows: Value[][]): Promise<number[]>;
  close(): Promise<void>;
}

/** The replica's directory: its databases by file name, and the files around them. */
export interface Folder {
  open(name: string): Promise<Db>;
  /** The absolute path of name, as ATTACH takes it. */
  path(name: string): string;
  list(): Promise<string[]>;
  exists(name: string): Promise<boolean>;
  read(name: string): Promise<string | undefined>;
  write(name: string, text: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  remove(name: string): Promise<void>;
  /** Downloads url into name, sending headers only there; the HTTP status. */
  download(url: ServerUrl, name: string, headers: Record<string, string>): Promise<number>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Only the spec's pattern: lowercase hex, version 7, variant 10xx. */
export const isId = (text: unknown): text is string => typeof text === 'string' && UUID.test(text);

/** The SQL that binds an id, given as its canonical string, as its 16 bytes. */
export const ID = "unhex(?, '-')";

/** The SQL that reads the id BLOB column as its canonical string; NULL stays NULL. */
export function uuid(column: string): string {
  const hex = `hex(${column})`;
  // hex(NULL) is '', not NULL.
  return (
    `CASE WHEN ${column} IS NOT NULL THEN lower(substr(${hex}, 1, 8) || '-' || ` +
    `substr(${hex}, 9, 4) || '-' || substr(${hex}, 13, 4) || '-' || substr(${hex}, 17, 4) || ` +
    `'-' || substr(${hex}, 21)) END`
  );
}

/** id, refusing anything but the spec's pattern, for binding through ID. */
export function id(text: string): string {
  if (!isId(text)) throw new Error(`Not an id: ${text}`);
  return text;
}

export const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** The first column of the first row, or undefined. */
export async function scalar(db: Db, sql: string, args?: Value[]): Promise<Value | undefined> {
  const [row] = await db.all(sql, args);
  return row === undefined ? undefined : Object.values(row)[0];
}
