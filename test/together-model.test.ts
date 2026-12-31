// Avery (1) opens Watch Together on a title (20); Helga (2) and Jason (3) are
// other profiles the server lets Avery see, and it names no one else.
import {
  TogetherBannerModel,
  TogetherModel,
  stillWatching,
  type Together,
} from '../src/app/together';
import {PLATFORM} from '../src/app/link';
import {FakeServer, quietEvents} from './support/fake-server';
import {uid} from './support/fixture';

let server: FakeServer;
beforeEach(() => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate']});
  server = new FakeServer();
});
afterEach(() => jest.useRealTimers());

const member = (
  n: number,
  name: string,
  extra: Partial<Together['members'][number]> = {},
): Together['members'][number] => ({
  accountId: uid(n),
  name,
  role: 'guest',
  deviceName: `${name}’s TV`,
  platform: PLATFORM,
  present: true,
  joinedAt: `2026-12-14T10:0${n}:00Z`,
  ...extra,
});

const together = (extra: Partial<Together> = {}): Together =>
  ({
    id: uid(50),
    itemId: uid(20),
    kind: 'movie',
    title: 'Dune',
    status: 'waiting',
    started: false,
    members: [member(2, 'Helga')],
    joinBy: '2026-12-14T11:00:00Z',
    joinMsLeft: 1000,
    playing: false,
    positionMs: 0,
    version: 1,
    serverTime: '2026-12-14T10:00:00Z',
    openedAt: '2026-12-14T10:00:00Z',
    serverTimeMs: 1000,
    effectiveAtMs: 0,
    effectivePositionMs: 0,
    ...extra,
  } as Together);

const mine = (n = 1) => member(n, 'Avery', {thisDevice: true});

const model = () => new TogetherModel({api: server.api(), itemId: uid(20), profileId: uid(1)});

/** The title's lists, with `itemId`, and the banner's, without. */
const lists = () => server.sent.filter((s) => s.method === 'GET' && s.path === '/watch-together');
const listed = () => lists().filter((s) => s.query.has('itemId')).length;

/** `GET /events` answering the cursor at once, then holding each poll until heard tells it a batch. */
function eventStream() {
  let tell: (a: {body: unknown}) => void = () => {};
  server.on('GET /events', (url) =>
    url.searchParams.has('after')
      ? new Promise((r) => (tell = r))
      : {body: {cursor: '0', resync: false, events: []}},
  );
  const polls = () => server.paths('GET').filter((p) => p === '/events').length;
  const heard = async (events: unknown[], resync = false) => {
    tell({body: {cursor: String(polls()), resync, events}});
    await jest.advanceTimersByTimeAsync(0);
  };
  return {polls, heard};
}

const opened = (itemId: string) => ({kind: 'watch_together', change: 'opened', itemId});

test('an open one this device is not in is an invite that says whom to join', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together()]}}));
  const t = model();
  await t.refresh();
  expect(server.sent[0].query.get('itemId')).toBe(uid(20));
  expect(t.current).toBeUndefined();
  expect(t.joinLabel).toBe('Join Helga');
  expect(t.canOpen).toBe(false);
});

test('listing the title again tells the screen only when the invite it shows changes', async () => {
  let items = [together()];
  server.on('GET /watch-together', () => ({body: {items}}));
  const t = model();
  const told = jest.fn();
  t.subscribe(told);
  await t.refresh();
  expect(told).toHaveBeenCalledTimes(1);
  // A later answer about the same one, its clock moved on.
  items = [together({serverTime: '2026-12-14T10:00:05Z', serverTimeMs: 6000, joinMsLeft: 500})];
  await t.refresh();
  expect(told).toHaveBeenCalledTimes(1);
  items = [together({members: [member(3, 'Jason'), member(2, 'Helga')]})];
  await t.refresh();
  expect(told).toHaveBeenCalledTimes(2);
  expect(t.joinLabel).toBe('Join Jason');
  items = [];
  await t.refresh();
  expect(told).toHaveBeenCalledTimes(3);
  expect(t.canOpen).toBe(true);
});

test('an ended one is not offered', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together({status: 'ended'})]}}));
  const t = model();
  await t.refresh();
  expect(t.joinLabel).toBeUndefined();
  expect(t.canOpen).toBe(true);
});

test('joining takes this device into the lobby, named You beside the others', async () => {
  const joined = together({members: [member(2, 'Helga'), mine()], version: 2});
  server.on('GET /watch-together', () => ({body: {items: [together()]}}));
  server.on(`POST /watch-together/${uid(50)}/join`, () => ({body: joined}));
  const t = model();
  await t.refresh();
  await t.join();
  expect(server.sent[1].query.get('waits')).toBe('true');
  expect(t.inLobby).toBe(true);
  expect(t.lobbyHeading).toBe('Watch Together · 2 here');
  expect(t.lobbyMembers.map((m) => m.name)).toEqual(['Helga', 'You']);
  expect(t.syncLabel).toBe('In sync with Helga');
  expect(t.joinLabel).toBeUndefined();
  expect(t.error).toBeUndefined();
});

test('opening one makes a lobby of one, which is Watch Together alone', async () => {
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({members: [mine()]}),
  }));
  const t = model();
  await t.open();
  expect(server.sent[0].body).toEqual({itemId: uid(20)});
  expect(t.syncLabel).toBe('Watch Together');
  expect(stillWatching(t.current!, uid(1))).toBeUndefined();
});

test('a refused action shows the server’s words and changes nothing', async () => {
  server.on('POST /watch-together', () => ({
    status: 404,
    body: {code: 'not_found', message: 'That title isn’t for you.'},
  }));
  const t = model();
  await t.open();
  expect(t.error).toBe('That title isn’t for you.');
  expect(t.current).toBeUndefined();
});

test('Play together plays for every member from the shared position and the start opens the player once', async () => {
  const lobby = together({members: [mine(), member(2, 'Helga')], positionMs: 5000});
  const playing = {...lobby, playing: true, started: true, version: 2, effectivePositionMs: 5000};
  server.on('POST /watch-together', () => ({status: 201, body: lobby}));
  server.on(`PUT /watch-together/${uid(50)}/state`, () => ({body: playing}));
  const t = model();
  const starts: number[] = [];
  t.onStart = (ms) => starts.push(ms);
  await t.open();
  await t.playTogether();
  const put = server.sent[1];
  expect(put.body).toEqual({playing: true, positionMs: 5000});
  expect(starts).toEqual([5000]);
  expect(t.inLobby).toBe(false);
  // The same start, heard again, opens no second player.
  await t.playTogether();
  expect(starts).toEqual([5000]);
});

test('an answer older than one applied is dropped', async () => {
  const t = model();
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({members: [mine()], version: 5}),
  }));
  await t.open();
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({members: [mine(), member(2, 'Helga')], version: 4}),
  }));
  await t.open();
  expect(t.current?.version).toBe(5);
  expect(t.lobbyMembers).toHaveLength(1);
});

test('leaving takes this device out at once, and a later answer for it is ignored', async () => {
  server.on('POST /watch-together', () => ({status: 201, body: together({members: [mine()]})}));
  server.on(`DELETE /watch-together/${uid(50)}`, () => ({status: 204}));
  const t = model();
  await t.open();
  await t.leave();
  expect(t.current).toBeUndefined();
  const del = server.sent.at(-1)!;
  expect([del.method, del.query.get('scope')]).toEqual(['DELETE', 'self']);
  server.on('GET /watch-together', () => ({body: {items: [together({members: [mine()]})]}}));
  await t.refresh();
  expect(t.current).toBeUndefined();
  expect(t.joinLabel).toBeUndefined();
});

test('End for All says everyone, and another’s ending closes it with who did it', async () => {
  server.on('POST /watch-together', () => ({status: 201, body: together({members: [mine()]})}));
  server.on(`DELETE /watch-together/${uid(50)}`, () => ({status: 204}));
  const a = model();
  await a.open();
  await a.endForAll();
  expect(server.sent.at(-1)!.query.get('scope')).toBe('everyone');

  const b = model();
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({id: uid(51), members: [mine(), member(2, 'Helga')]}),
  }));
  await b.open();
  server.on(`GET /watch-together/${uid(51)}`, () => ({
    body: together({
      id: uid(51),
      status: 'ended',
      version: 9,
      endedById: uid(2),
      endedByName: 'Helga',
    }),
  }));
  expect(await (b as unknown as {read(h: boolean): Promise<boolean>}).read(true)).toBe(true);
  const held = server.sent.at(-1)!;
  expect([held.query.get('afterVersion'), held.query.get('after')]).toEqual(['1', null]);
  expect(b.current).toBeUndefined();
  expect(b.ending).toEqual({notice: 'Helga ended Watch Together'});
});

test('members who leave a Watch Together that goes on are named for a few seconds', async () => {
  const t = model();
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({members: [mine(), member(2, 'Helga'), member(3, 'Jason')]}),
  }));
  await t.open();
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({members: [mine()], version: 2}),
  }));
  await t.open();
  expect(t.leftNotice).toBe('Helga and Jason left');
  jest.advanceTimersByTime(4000);
  expect(t.leftNotice).toBeUndefined();
});

test('what the player says while others watch', async () => {
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({
      members: [mine(), member(2, 'Helga'), member(3, 'Jason')],
      pausedById: uid(2),
      pausedByName: 'Helga',
    }),
  }));
  const t = model();
  await t.open();
  expect(stillWatching(t.current!, uid(1))).toBe('Helga and Jason are still watching Dune.');
  expect(t.pausedNotice).toBe('Helga paused');
});

test('the profile’s own other device is named by its device, and lists beside this one', async () => {
  const other = member(1, 'Avery', {thisDevice: false, deviceName: 'Bedroom'});
  server.on('POST /watch-together', () => ({
    status: 201,
    body: together({members: [mine(), other]}),
  }));
  const t = model();
  await t.open();
  expect(t.lobbyMembers.map((m) => m.name)).toEqual(['You', 'Bedroom']);
  expect(t.syncLabel).toBe('In sync with Bedroom');
});

test('a screen that shows it keeps it current, and the last to close leaves after a moment', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together()]}}));
  server.on('POST /watch-together', () => ({status: 201, body: together({members: [mine()]})}));
  // A member's held read, which nothing changes.
  server.on(`GET /watch-together/${uid(50)}`, () => new Promise(() => {}));
  server.on(`DELETE /watch-together/${uid(50)}`, () => ({status: 204}));
  server.on('GET /events', quietEvents);
  const t = new TogetherModel({
    api: server.api(),
    itemId: uid(20),
    profileId: uid(1),
    sleep: () => new Promise(() => {}),
  });
  const release = t.acquire();
  const second = t.acquire();
  await Promise.resolve();
  await jest.advanceTimersByTimeAsync(0);
  expect(t.joinLabel).toBe('Join Helga');
  await t.open();
  release();
  jest.advanceTimersByTime(1000);
  expect(t.current).toBeDefined();
  second();
  jest.advanceTimersByTime(1000);
  await jest.advanceTimersByTimeAsync(0);
  expect(t.current).toBeUndefined();
  expect(server.sent.at(-1)!.method).toBe('DELETE');
});

test('details list the title once, then only on a Watch Together event on it or a resync', async () => {
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const {heard} = eventStream();
  model().acquire();
  await jest.advanceTimersByTimeAsync(0);
  expect(listed()).toBe(1);
  await jest.advanceTimersByTimeAsync(15000);
  await heard([opened(uid(21)), {kind: 'playback', change: 'started', itemId: uid(20)}]);
  expect(listed()).toBe(1);
  await heard([opened(uid(20))]);
  expect(listed()).toBe(2);
  await heard([], true);
  expect(listed()).toBe(3);
});

test('an event heard while the title is being listed lists it again', async () => {
  let answer: (a: {body: unknown}) => void = () => {};
  server.on('GET /watch-together', () =>
    listed() === 1 ? new Promise((r) => (answer = r)) : {body: {items: [together()]}},
  );
  const {heard} = eventStream();
  const t = model();
  t.acquire();
  await jest.advanceTimersByTimeAsync(0);
  expect(listed()).toBe(1);
  await heard([opened(uid(20))]);
  answer({body: {items: []}});
  await jest.advanceTimersByTimeAsync(0);
  expect(listed()).toBe(2);
  expect(t.joinLabel).toBe('Join Helga');
});

test('a list that fails is asked again after a wait, as no event may come', async () => {
  let up = false;
  server.on('GET /watch-together', () =>
    up ? {body: {items: [together()]}} : {status: 503, body: {code: 'unavailable', message: ''}},
  );
  eventStream();
  const t = model();
  t.acquire();
  await jest.advanceTimersByTimeAsync(0);
  expect(listed()).toBe(1);
  up = true;
  await jest.advanceTimersByTimeAsync(5000);
  expect(listed()).toBe(2);
  expect(t.joinLabel).toBe('Join Helga');
  await jest.advanceTimersByTimeAsync(15000);
  expect(listed()).toBe(2);
});

test('the banner and the details on one server client share one event poll', async () => {
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const {heard, polls} = eventStream();
  const api = server.api();
  const stopBanner = new TogetherBannerModel({api, profileId: uid(1)}).follow();
  const release = new TogetherModel({api, itemId: uid(20), profileId: uid(1)}).acquire();
  await jest.advanceTimersByTimeAsync(0);
  expect(polls()).toBe(2);
  await heard([opened(uid(20))]);
  expect([lists().length - listed(), listed()]).toEqual([2, 2]);
  stopBanner();
  await heard([opened(uid(20))]);
  expect([lists().length - listed(), listed()]).toEqual([2, 3]);
  release();
  await jest.advanceTimersByTimeAsync(600);
  const closed = polls();
  await heard([opened(uid(20))]);
  expect([listed(), polls()]).toEqual([3, closed]);
});

test('a screen reopened just after it closed lists once over, and a closed one asks nothing more', async () => {
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const {heard, polls} = eventStream();
  const t = model();
  t.acquire()();
  // Past the grace, while the first waits for an event.
  await jest.advanceTimersByTimeAsync(600);
  const release = t.acquire();
  await jest.advanceTimersByTimeAsync(0);
  const from = listed();
  await heard([opened(uid(20))]);
  expect(listed() - from).toBe(1);
  release();
  await jest.advanceTimersByTimeAsync(600);
  const closed = [listed(), polls()];
  await heard([opened(uid(20))]);
  await jest.advanceTimersByTimeAsync(20000);
  expect([listed(), polls()]).toEqual(closed);
});

test('nothing is asked while the screen is hidden, and it lists at once on showing again', async () => {
  server.on('GET /watch-together', () => ({body: {items: []}}));
  const {heard, polls} = eventStream();
  const t = model();
  t.acquire();
  await jest.advanceTimersByTimeAsync(0);
  expect(listed()).toBe(1);
  const resume = t.pause();
  const hidden = polls();
  await heard([opened(uid(20))]);
  await jest.advanceTimersByTimeAsync(30000);
  expect([listed(), polls()]).toEqual([1, hidden]);
  resume();
  await jest.advanceTimersByTimeAsync(0);
  expect(listed()).toBe(2);
  await jest.advanceTimersByTimeAsync(5000);
  expect(listed()).toBe(2);
});

test('an attached player is the only poll, and the lobby is read again at once when it detaches', async () => {
  const lobby = together({members: [mine()]});
  server.on('POST /watch-together', () => ({status: 201, body: lobby}));
  server.on(`GET /watch-together/${uid(50)}`, () => ({body: lobby}));
  const naps: number[] = [];
  const t = new TogetherModel({
    api: server.api(),
    itemId: uid(20),
    profileId: uid(1),
    sleep: (ms) => {
      naps.push(ms);
      return new Promise((r) => setTimeout(r, ms));
    },
  });
  await t.open();
  t.acquire();
  await jest.advanceTimersByTimeAsync(0);
  const port = {paused: () => true, ms: () => 0, play() {}, pause() {}, seek() {}};
  t.attach(port);
  await jest.advanceTimersByTimeAsync(1000);
  naps.length = 0;
  await jest.advanceTimersByTimeAsync(20000);
  expect(naps).toEqual([]);
  t.detach();
  const reads = () =>
    server.sent.filter((s) => s.query.has('afterVersion') && !s.query.has('rttMs'));
  const from = reads().length;
  await jest.advanceTimersByTimeAsync(0);
  expect(reads().length).toBe(from + 1);
});

test('an attached player follows the shared state through the core sync and leaves with the model', async () => {
  jest.useRealTimers();
  const lobby = together({members: [mine()], serverTimeMs: Date.now()});
  server.on('POST /watch-together', () => ({status: 201, body: lobby}));
  server.on(`GET /watch-together/${uid(50)}`, () => ({
    body: {
      ...lobby,
      playing: true,
      started: true,
      version: 2,
      serverTimeMs: Date.now(),
      effectiveAtMs: Date.now() - 10,
      effectivePositionMs: 60000,
    },
  }));
  const t = model();
  await t.open();
  const port = {
    paused: jest.fn(() => true),
    ms: jest.fn(() => 0),
    play: jest.fn(),
    pause: jest.fn(),
    seek: jest.fn(),
  };
  const sync = t.attach(port);
  await new Promise((r) => setTimeout(r, 100));
  expect(port.play).toHaveBeenCalled();
  expect(port.seek).toHaveBeenCalledWith(expect.any(Number));
  expect(port.seek.mock.calls[0][0]).toBeGreaterThanOrEqual(60000);
  expect(t.current?.version).toBe(2);
  t.detach();
  expect(sync?.stopped).toBe(true);
});

// The banner

const banner = () => new TogetherBannerModel({api: server.api(), profileId: uid(1)});

test('the banner names each person once and offers the newest this device is not in', async () => {
  const twoDevices = [
    member(2, 'Helga'),
    member(2, 'Helga', {deviceName: 'Kitchen'}),
    member(3, 'Jason'),
  ];
  server.on('GET /watch-together', () => ({
    body: {
      items: [
        together({id: uid(51), members: [mine()], title: 'Mine'}),
        together({id: uid(52), members: twoDevices, title: 'Dune'}),
        together({id: uid(53), title: 'Older'}),
      ],
    },
  }));
  const b = banner();
  await b.refresh();
  expect(b.shown?.id).toBe(uid(52));
  expect(b.text).toBe('Helga and Jason are in a Watch Together for Dune.');
  expect(b.faces.map((m) => m.name)).toEqual(['Helga', 'Jason']);
});

test('the banner offers none of a kind or status a newer server adds', async () => {
  server.on('GET /watch-together', () => ({
    body: {
      items: [
        together({id: uid(51), kind: 'podcast' as never, title: 'Casts'}),
        together({id: uid(52), status: 'paused' as never, title: 'Later'}),
        together({id: uid(53), kind: 'video', title: 'Dune'}),
      ],
    },
  }));
  const b = banner();
  await b.refresh();
  expect(b.shown?.id).toBe(uid(53));
});

test('the banner keeps the latest list when an older one answers after it', async () => {
  const answers: ((a: {body: unknown}) => void)[] = [];
  server.on('GET /watch-together', () => new Promise((r) => answers.push(r)));
  const b = banner();
  const older = b.refresh();
  const newer = b.refresh();
  await jest.advanceTimersByTimeAsync(0);
  expect(answers).toHaveLength(2);
  answers[1]({body: {items: []}});
  await newer;
  answers[0]({body: {items: [together({id: uid(52)})]}});
  await older;
  expect(b.shown).toBeUndefined();
});

test('the banner redraws only when what it shows changes', async () => {
  let items = [together({id: uid(52)})];
  server.on('GET /watch-together', () => ({body: {items}}));
  const b = banner();
  const told = jest.fn();
  b.subscribe(told);
  await b.refresh();
  expect(told).toHaveBeenCalledTimes(1);
  items = [together({id: uid(52), serverTimeMs: 6000, joinMsLeft: 500, version: 2})];
  await b.refresh();
  expect(told).toHaveBeenCalledTimes(1);
  items = [together({id: uid(52), members: [member(2, 'Helga'), member(3, 'Jason')]})];
  await b.refresh();
  expect(told).toHaveBeenCalledTimes(2);
  expect(b.text).toBe('Helga and Jason are in a Watch Together for Dune.');
});

test('the banner asks on following, then only on a Watch Together event or a resync, until stopped', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together({id: uid(52)})]}}));
  const {heard, polls} = eventStream();
  const b = banner();
  const stop = b.follow();
  await jest.advanceTimersByTimeAsync(0);
  expect(lists().length).toBe(1);
  expect(b.shown?.id).toBe(uid(52));
  expect(polls()).toBe(2);
  await heard([{kind: 'playback', change: 'started', itemId: uid(20)}]);
  expect(lists().length).toBe(1);
  await heard([{kind: 'watch_together', change: 'joined', watchTogetherId: uid(52)}]);
  expect(lists().length).toBe(2);
  await heard([], true);
  expect(lists().length).toBe(3);
  // Nothing is asked over 15 seconds of quiet.
  await jest.advanceTimersByTimeAsync(15000);
  expect(lists().length).toBe(3);
  stop();
  const stopped = polls();
  await heard([{kind: 'watch_together', change: 'ended', watchTogetherId: uid(52)}]);
  expect([lists().length, polls()]).toEqual([3, stopped]);
});

test('the banner follows only Watch Together events on a server that lists events-exact-kinds', async () => {
  server.on('GET /watch-together', () => ({body: {items: []}}));
  server.on('GET /health', () => ({body: {status: 'ok', features: ['events-exact-kinds']}}));
  eventStream();
  const stop = banner().follow();
  await jest.advanceTimersByTimeAsync(0);
  const ask = server.sent.find((s) => s.path === '/events');
  expect(ask?.query.getAll('kinds')).toEqual(['watch_together']);
  expect(ask?.query.get('exact')).toBe('true');
  stop();
});

test('dismissing a banner moves to the next, and none left hides it', async () => {
  server.on('GET /watch-together', () => ({
    body: {
      items: [together({id: uid(52), title: 'Dune'}), together({id: uid(53), title: 'Arrival'})],
    },
  }));
  const b = banner();
  await b.refresh();
  expect(b.text).toBe('Helga is in a Watch Together for Dune.');
  b.dismiss();
  expect(b.text).toBe('Helga is in a Watch Together for Arrival.');
  b.dismiss();
  expect(b.text).toBeUndefined();
  // Asked again, a dismissed one stays hidden.
  await b.refresh();
  expect(b.text).toBeUndefined();
});

test('joining from the banner says which title to open, and a refusal stays shown', async () => {
  server.on('GET /watch-together', () => ({body: {items: [together({id: uid(52)})]}}));
  server.on(`POST /watch-together/${uid(52)}/join`, () => ({
    body: together({id: uid(52), members: [member(2, 'Helga'), mine()], version: 2}),
  }));
  const b = banner();
  await b.refresh();
  const joined = await b.join();
  expect(joined?.itemId).toBe(uid(20));
  expect(b.text).toBeUndefined();

  server.on('GET /watch-together', () => ({body: {items: [together({id: uid(54)})]}}));
  server.on(`POST /watch-together/${uid(54)}/join`, () => ({
    status: 404,
    body: {code: 'not_found', message: 'Gone.'},
  }));
  await b.refresh();
  expect(await b.join()).toBeUndefined();
  expect(b.error).toBe('Gone.');
  expect(b.text).toBeDefined();
});
