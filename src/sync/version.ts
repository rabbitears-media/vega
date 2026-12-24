/** The server API this build is written against: the core package's version, which a unit test holds it to. */
export const API_VERSION = '0.59.0';

/**
 * The API version each batch of queued actions claims: the oldest server
 * release whose spec has the same requests the queue sends, so every server
 * from it on replays them. REPLAY_FINGERPRINT hashes those requests in the
 * core package's spec, and a unit test fails when they change.
 */
export const REPLAY_VERSION = '0.58.0';
export const REPLAY_FINGERPRINT = 'c7324a8c58f4db6b';
