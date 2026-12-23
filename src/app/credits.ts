// Credits: the services the server credits, and the open-source packages this app ships.
import {ok, type Api, type Schemas} from '@rabbit-ears/core';

export type CreditSource = Schemas['CreditSource'];

/** One package of generated/open-source.json, which `make open-source` writes. */
export interface OpenSourcePackage {
  name: string;
  version: string;
  /** An SPDX license identifier. */
  license: string;
  text: string;
}

/** The services the server uses, by name; its extensions' credits are the admin's. */
export async function creditSources(api: Api): Promise<CreditSource[]> {
  return (await ok(api.GET('/credits'))).sources;
}

/** Where a source lives, as a host: no scheme, `www.` or path. */
export const sourceHost = (url: string): string =>
  url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[/?#]/)[0];

/** A license's paragraphs, which the remote steps through a block at a time. */
export const licenseParagraphs = (text: string): string[] =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
