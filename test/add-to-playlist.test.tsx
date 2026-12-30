// Add to playlist: the playlists asked for once per profile, not per replaced profile object.
import {act, render, screen} from '@testing-library/react-native';
import React from 'react';
import type {AppModel, Profile} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {AddToPlaylist} from '../src/ui/screens/detail/AddToPlaylist';
import {FakeServer} from './support/fake-server';
import {uid} from './support/fixture';

const avery = {id: uid(1), name: 'Avery', kind: 'adult'} as Profile;

test('a /me read replacing the profile object does not ask for the playlists again', async () => {
  const server = new FakeServer();
  server.on(`GET /profiles/${uid(1)}/playlists`, () => ({
    body: {items: [{id: uid(5), name: 'Friday', kind: 'movies', itemCount: 0}]},
  }));
  const listeners = new Set<() => void>();
  const model = {
    api: server.api(),
    profile: avery,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <AddToPlaylist target={{kind: 'movies', itemId: uid(9)}} onClose={() => {}} />
    </ModelContext.Provider>,
  );
  expect(await screen.findByText('Friday')).toBeTruthy();
  model.profile = {...avery};
  await act(async () => listeners.forEach((l) => l()));
  expect(server.sent.filter((s) => s.path.endsWith('/playlists'))).toHaveLength(1);
});
