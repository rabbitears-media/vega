// The shell over Avery's (1) Home, under the Watch Together banner Helga's (2)
// one brings: focus leaving with the banner goes where Apple TV sends it, the
// shown screen's own, never to the first tab by default.
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider} from '../src/ui/nav';
import {Stack} from '../src/ui/Shell';
import {BASE, FakeServer, quietEvents} from './support/fake-server';
import {askedFocus, trappingRow} from './support/focus';
import {Fixture, account, sqlId, uid} from './support/fixture';
import {takeMarkers} from './support/ready';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';

// The shell's playback is not what these draw.
jest.mock('../src/player/w3c', () => ({W3cOutput: class {}, vegaEnv: () => ({})}));
jest.mock('../src/ui/screens/player/surface', () => ({VideoSurface: () => null}));

jest.setTimeout(60000);

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

test('Dismiss with focus on it sends focus to the shown tab, then into its screen', async () => {
  const replica = await fixture.v1(async (db) => {
    await account(db, 1, 'Avery');
    await db.run(`INSERT INTO library VALUES (${sqlId(100)}, 'Movies', 'movies')`);
    await db.run(
      `INSERT INTO item(id, library_id, kind, parsed_title, added_at) VALUES (${sqlId(11)}, ${sqlId(
        100,
      )}, 'movie', 'Antenna', 0)`,
    );
  });
  replica.profile = uid(1);
  const server = new FakeServer().on('GET /events', quietEvents);
  const at = '2026-01-01T00:00:00Z';
  server.on(`GET /profiles/${uid(1)}/home`, () => ({
    body: {
      rows: [
        {
          kind: 'recently_added',
          entries: [
            {
              item: {
                id: uid(11),
                libraryId: uid(100),
                kind: 'movie',
                parsedTitle: 'Antenna',
                addedAt: at,
                createdAt: at,
                modifiedAt: at,
              },
            },
          ],
        },
      ],
    },
  }));
  server.on('GET /watch-together', () => ({
    body: {
      items: [
        {
          id: uid(50),
          itemId: uid(11),
          kind: 'movie',
          title: 'Antenna',
          status: 'waiting',
          members: [{accountId: uid(2), name: 'Helga', role: 'host', present: true, joinedAt: at}],
        },
      ],
    },
  }));
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), name: 'Avery', kind: 'adult'},
    session: {replica},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: () => {},
  } as unknown as AppModel;
  const asked = askedFocus();
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        <Stack />
      </NavProvider>
    </ModelContext.Provider>,
  );
  const dismiss = await screen.findByLabelText('Dismiss', {}, {timeout: 10000});
  await screen.findByLabelText('Antenna', {}, {timeout: 10000});
  expect(takeMarkers()).toEqual(expect.arrayContaining(['tab home', 'home']));
  // Each row keeps Left and Right at its ends: the banner's, the tabs', and Home's.
  for (const [a, b] of [
    ['Join', 'Dismiss'],
    ['Home', 'Search'],
  ]) {
    expect(trappingRow(screen.getByLabelText(a))).toBeDefined();
    expect(trappingRow(screen.getByLabelText(a))).toBe(trappingRow(screen.getByLabelText(b)));
  }
  expect(trappingRow(screen.getByLabelText('Antenna'))).toBeDefined();
  // Up from the screen onto the banner.
  fireEvent(screen.getByLabelText('Antenna'), 'focus');
  fireEvent(screen.getByLabelText('Antenna'), 'blur');
  fireEvent(dismiss, 'focus');
  asked.length = 0;
  await act(async () => fireEvent.press(dismiss));
  // Still drawn while it holds focus, or the platform would hand focus to Home.
  expect(screen.getByTestId('together-banner')).toBeTruthy();
  expect(asked).toEqual(['tab-home']);
  await act(async () => {
    fireEvent(screen.getByTestId('tab-home'), 'focus');
    fireEvent(dismiss, 'blur');
  });
  expect(screen.queryByTestId('together-banner')).toBeNull();
  expect(asked).toEqual(['tab-home', 'Antenna']);
});
