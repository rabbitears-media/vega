// Songs 41, 42 and 43 queued for Avery (1); each plays in its own session.
import {AudioPlayer, type AudioState} from '../src/player/audio';
import {BASE, FakeServer} from './support/fake-server';
import {uid} from './support/fixture';
import {FakeOutput, fakeEnv, settle, stream} from './player-support';

function setup() {
  const server = new FakeServer();
  const output = new FakeOutput();
  let session = 300;
  server.on('POST /playback/sessions', () => ({
    status: 201,
    body: stream(++session, {streamKind: 'file', streamUrl: `/song/${session}.flac`}),
  }));
  const player = new AudioPlayer({
    api: server.api(),
    base: BASE,
    profileId: uid(1),
    output,
    env: fakeEnv,
  });
  players.push(player);
  const states: AudioState[] = [];
  player.subscribe((s) => states.push(s));
  return {server, output, player, states};
}

const players: AudioPlayer[] = [];
afterEach(() => Promise.all(players.splice(0).map((p) => p.stop())));

const songs = [{itemId: uid(41), playlistId: uid(70)}, {itemId: uid(42)}, {itemId: uid(43)}];
const started = (server: FakeServer) =>
  server.sent
    .filter((s) => s.method === 'POST' && s.path === '/playback/sessions')
    .map((s) => (s.body as any).itemId);
const ended = (server: FakeServer) =>
  server.sent.filter((s) => s.method === 'DELETE').map((s) => s.path.split('/').pop());

test('plays a song in a session of its own, and the next when it ends, ending the last', async () => {
  const {server, output, player, states} = setup();
  await player.play(songs, 0);
  expect(server.sent[0].body).toMatchObject({
    profileId: uid(1),
    itemId: uid(41),
    playlistId: uid(70),
    positionMs: 0,
  });
  expect(output.loads[0].source).toEqual({url: `${BASE}/song/301.flac`, kind: 'file', startMs: 0});
  output.emit('playing');
  expect(states.at(-1)).toEqual({kind: 'playing', index: 0});
  output.position = 200_000;
  output.emit('ended');
  await settle();
  expect(started(server)).toEqual([uid(41), uid(42)]);
  expect(ended(server)).toEqual([uid(301)]);
  expect(server.sent.find((s) => s.method === 'DELETE')?.query.get('positionMs')).toBe('200000');
  expect(player.index).toBe(1);
});

test('previous restarts a song played a while, else goes back one; next past the end stops', async () => {
  const {server, output, player, states} = setup();
  await player.play(songs, 2);
  output.position = 10_000;
  await player.previous();
  expect(output.seeks).toEqual([0]);
  output.position = 1_000;
  await player.previous();
  expect(started(server)).toEqual([uid(43), uid(42)]);
  await player.next();
  await player.next();
  expect(states.at(-1)).toEqual({kind: 'ended'});
  expect(output.stopped).toBe(true);
});

test('a song no entry of which plays is skipped after the server is told', async () => {
  const {server, output, player, states} = setup();
  server.on(`POST /playback/sessions/${uid(301)}/events`, () => ({
    status: 409,
    body: {code: 'conflict', message: 'none'},
  }));
  await player.play(songs, 0);
  output.emit('failed', 'Media error 4');
  await settle();
  expect(states).toContainEqual(expect.objectContaining({kind: 'failed', index: 0}));
  expect(started(server)).toEqual([uid(41), uid(42)]);
});

test('the music screens decide what follows a song, as repeat does', async () => {
  const {server, output, player} = setup();
  (player as any).o.advance = (i: number) => i;
  await player.play(songs, 1);
  output.emit('ended');
  await settle();
  expect(started(server)).toEqual([uid(42), uid(42)]);
});
