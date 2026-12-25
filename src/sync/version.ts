/** The server API this build is written against: the core package's version, which a unit test holds it to. */
export const API_VERSION = '0.60.0';

/**
 * The API version each batch of queued actions claims: the oldest server
 * release whose spec has the same requests the queue sends, so every server
 * from it on replays them. REPLAY_FINGERPRINT hashes those requests in the
 * core package's spec, and a unit test fails when they change.
 */
export const REPLAY_VERSION = '0.60.0';
export const REPLAY_FINGERPRINT = '6fc739ddccc90402';
