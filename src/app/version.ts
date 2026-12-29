import built from '../../generated/version.json';
import {API_VERSION} from '../sync/version';

/** This app's own version, M.m.N, as `make build` stamps it. */
export const APP_VERSION: string = built.version;

/** The client this app is to the server, by the spec's `device` security scheme. */
export const CLIENT_NAME = 'vega';

/** What every request to the server sends: this client, the server release it is built for and its own version. */
export const CLIENT_HEADERS: Record<string, string> = {
  'X-Client-Name': CLIENT_NAME,
  'X-Client-Api-Version': API_VERSION,
  'X-Client-Version': APP_VERSION,
};
