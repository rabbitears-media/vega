// The YouTube screens drawn from the replica of test/support/youtube-fixture.ts
// for Avery (1): the tab's videos and channels, a channel and a video, and
// playing a video pushing the player.
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import React from 'react';
import {ScrollView, Text} from 'react-native';
import type {AppModel} from '../src/app/model';
import {ModelContext} from '../src/ui/model-context';
import {NavProvider, useNav} from '../src/ui/nav';
import {ChannelScreen} from '../src/ui/screens/youtube/ChannelScreen';
import {VideoScreen} from '../src/ui/screens/youtube/VideoScreen';
import {YouTubeScreen} from '../src/ui/screens/youtube/YouTubeScreen';
import {BASE} from './support/fake-server';
import {Fixture, uid} from './support/fixture';
import {build} from './support/youtube-fixture';
import {imageSource} from '../src/app/model';
import {serverUrl} from '@rabbit-ears/core';
// @ts-expect-error The mock's own helper, absent from the platform's types.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {remote} from '@amazon-devices/react-native-kepler';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

function Pushed() {
  const nav = useNav();
  return <Text testID="pushed">{JSON.stringify(nav.stack)}</Text>;
}
const pushed = () => JSON.parse(screen.getByTestId('pushed').props.children);

async function draw(ui: React.ReactElement) {
  const {replica, queue, server} = await build(fixture);
  const model = {
    api: server.api(),
    base: BASE,
    profile: {id: uid(1), kind: 'adult'},
    session: {replica, queue, catchUp: () => {}},
    image: (p?: string) => imageSource(BASE, 'token', p),
    url: (p?: string) => serverUrl(BASE, p),
    subscribe: () => () => {},
    fail: (_: string, e: unknown) => {
      throw e;
    },
  } as unknown as AppModel;
  render(
    <ModelContext.Provider value={model}>
      <NavProvider>
        {ui}
        <Pushed />
      </NavProvider>
    </ModelContext.Provider>,
  );
  return {server};
}

const wait = {timeout: 10000};

/** Play/Pause with the control labeled `label` focused, as the remote sends it. */
const playKey = async (label: string) => {
  fireEvent(screen.getByLabelText(label), 'focus');
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 0}));
  await act(async () => remote({eventType: 'playpause', eventKeyAction: 1}));
  fireEvent(screen.getByLabelText(label), 'blur');
};

test('the tab lists videos newest first, opens one, and switches to channels', async () => {
  await draw(<YouTubeScreen />);
  expect(await screen.findByLabelText('Secret', {}, wait)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Hush'));
  expect(pushed()).toEqual([{name: 'video', params: {id: uid(24)}}]);
  fireEvent.press(screen.getByLabelText('Channels'));
  fireEvent.press(await screen.findByLabelText('Workbench', {}, wait));
  expect(pushed().at(-1)).toEqual({name: 'channel', params: {id: uid(11)}});
  expect(screen.getByText('3 videos')).toBeTruthy();
}, 30000);

test('the Unwatched filter leaves out watched videos', async () => {
  await draw(<YouTubeScreen />);
  await screen.findByLabelText('Dovetails', {}, wait);
  fireEvent.press(screen.getByLabelText('All'));
  await screen.findByLabelText('Unwatched only', {}, wait);
  expect(screen.queryByLabelText('Dovetails')).toBeNull();
  expect(screen.getByLabelText('Chisels')).toBeTruthy();
}, 30000);

test('a channel resumes its video in progress and lists its own', async () => {
  await draw(<ChannelScreen params={{id: uid(11)}} />);
  expect(await screen.findByText('Workbench', {}, wait)).toBeTruthy();
  expect(screen.getByLabelText('Vises')).toBeTruthy();
  expect(screen.queryByLabelText('Hush')).toBeNull();
  expect(screen.queryByLabelText('Play')).toBeNull();
  fireEvent.press(screen.getByLabelText('Resume'));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(22)}}]);
}, 30000);

test('a channel with no video in progress plays its newest from the start', async () => {
  await draw(<ChannelScreen params={{id: uid(12)}} />);
  expect(await screen.findByText('Quiet', {}, wait)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Play'));
  expect(pushed()).toEqual([{name: 'player', params: {id: uid(24), startMs: '0'}}]);
}, 30000);

test('a video resumes where it stopped, links its channel and its neighbors', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  expect(await screen.findByLabelText('Resume', {}, wait)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Resume'));
  fireEvent.press(screen.getByLabelText('Workbench'));
  fireEvent.press(screen.getByLabelText('Next: Vises'));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(22)}},
    {name: 'channel', params: {id: uid(11)}},
    {name: 'video', params: {id: uid(23)}},
  ]);
}, 30000);

test('a video lists its neighbors above more from its channel', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  await screen.findByLabelText('Next: Vises', {}, wait);
  const tree = JSON.stringify(screen.toJSON());
  const at = (text: string) => tree.indexOf(text);
  expect(at('Next: Vises')).toBeGreaterThan(-1);
  expect(at('Next: Vises')).toBeLessThan(at('More from Workbench'));
  expect(at('More from Workbench')).toBeGreaterThan(-1);
}, 30000);

test('focus in a video’s header scrolls the whole header into view, and focus in its tiles does not', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  await screen.findByLabelText('Next: Vises', {}, wait);
  expect(screen.getByLabelText('Resume').props.hasTVPreferredFocus).toBe(true);
  const scrollTo = ScrollView.prototype.scrollTo as jest.Mock;
  scrollTo.mockClear();
  fireEvent(screen.getByLabelText('Workbench'), 'focus');
  expect(scrollTo).toHaveBeenCalledWith({y: 0, animated: true});
  scrollTo.mockClear();
  fireEvent(screen.getByLabelText('Next: Vises'), 'focus');
  expect(scrollTo).not.toHaveBeenCalled();
}, 30000);

test('marking a video watched shows at once in its button', async () => {
  await draw(<VideoScreen params={{id: uid(22)}} />);
  fireEvent.press(await screen.findByLabelText('Mark as watched', {}, wait));
  expect(await screen.findByLabelText('Mark as unwatched', {}, wait)).toBeTruthy();
}, 30000);

test('a video of a channel the profile may not open is not available', async () => {
  await draw(<VideoScreen params={{id: uid(99)}} />);
  expect(await screen.findByText('Not available', {}, wait)).toBeTruthy();
}, 30000);

test('Play/Pause on a video tile plays the video where Select opens it', async () => {
  await draw(<YouTubeScreen />);
  expect(await screen.findByLabelText('Hush', {}, wait)).toBeTruthy();
  await playKey('Hush');
  await waitFor(() => expect(pushed()).toHaveLength(1));
  expect(pushed()[0]).toMatchObject({name: 'player', params: {id: uid(24)}});
}, 30000);

// As the channel's Play: its video in progress resumed, else its newest from the start.
test('Play/Pause on a channel tile plays as its Play does where Select opens it', async () => {
  await draw(<YouTubeScreen />);
  await screen.findByLabelText('Hush', {}, wait);
  fireEvent.press(screen.getByLabelText('Channels'));
  await screen.findByLabelText('Workbench', {}, wait);
  await playKey('Workbench');
  await waitFor(() => expect(pushed()).toHaveLength(1));
  await playKey('Quiet');
  await waitFor(() => expect(pushed()).toHaveLength(2));
  expect(pushed()).toEqual([
    {name: 'player', params: {id: uid(22)}},
    {name: 'player', params: {id: uid(24), startMs: '0'}},
  ]);
}, 30000);
