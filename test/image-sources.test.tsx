// Artwork carries the device's token to the server's own origin only: the
// screens' images, drawn from a signed-in app model's real sources.
import {Reporter} from '@rabbit-ears/core/report';
import {render} from '@testing-library/react-native';
import React from 'react';
import {Image} from 'react-native';
import {AppModel} from '../src/app/model';
import {CLIENT_HEADERS} from '../src/app/version';
import {ModelContext} from '../src/ui/model-context';
import {Art as DetailArt} from '../src/ui/screens/detail/parts';
import {Art as ListArt} from '../src/ui/screens/lists/art';
import {Art as MusicArt} from '../src/ui/screens/music/parts';
import {BASE, FakeServer} from './support/fake-server';
import {Fixture, uid} from './support/fixture';

let fixture: Fixture;
let model: AppModel;

beforeEach(async () => {
  fixture = new Fixture();
  const server = new FakeServer();
  server.on('GET /me', () => ({body: {}}));
  server.on('GET /health', () => ({body: {version: '0.51.0'}}));
  const kept = new Map<string, string>();
  model = new AppModel({
    storage: {
      get: (k) => kept.get(k),
      set: (k, v) => (v === undefined ? kept.delete(k) : kept.set(k, v)),
    },
    folder: fixture.folder,
    reporter: new Reporter(),
    fetch: server.fetch,
    deviceModel: 'Fire TV',
  });
  const me = {activeProfileId: uid(1), profiles: [{id: uid(1), name: 'Avery', kind: 'adult'}]};
  await model.signedIn({base: BASE, encrypted: true, health: {version: '0.51.0'}} as never, {
    token: 'secret',
    me: me as never,
  });
});
afterEach(async () => {
  await model.session?.end(false);
  fixture.remove();
});

const DRAWN: [string, (path: string) => React.ReactElement][] = [
  ['detail art', (path) => <DetailArt path={path} style={{}} />],
  ['list art', (path) => <ListArt model={model} url={path} style={{}} />],
  ['music art', (path) => <MusicArt path={path} size={100} />],
];

const draw = (el: React.ReactElement) =>
  render(<ModelContext.Provider value={model}>{el}</ModelContext.Provider>);

test.each(DRAWN)('%s loads a server path with the token', (_name, art) => {
  const {UNSAFE_queryAllByType} = draw(art('/api/v2/artwork/w500/a.jpg'));
  expect(UNSAFE_queryAllByType(Image).map((i) => i.props.source)).toEqual([
    {
      uri: `${BASE}/api/v2/artwork/w500/a.jpg`,
      headers: {...CLIENT_HEADERS, Authorization: 'Bearer secret'},
    },
  ]);
});

const OFF_SERVER = [
  'https://evil.com/a.jpg',
  '//evil.com/a.jpg',
  '@evil.com/a.jpg',
  '/\\evil.com/a',
];

test.each(DRAWN.flatMap(([name, art]) => OFF_SERVER.map((p) => [name, p, art] as const)))(
  '%s draws no image for %s',
  (_name, path, art) => {
    const {UNSAFE_queryAllByType} = draw(art(path));
    expect(UNSAFE_queryAllByType(Image)).toEqual([]);
  },
);
