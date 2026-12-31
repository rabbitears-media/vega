// The YouTube tab: every video the profile may browse, or its channels.
import React, {useMemo, useState} from 'react';
import {FlatList, ScrollView, View} from 'react-native';
import {
  patchVideos,
  VIDEO_SORTS,
  type Channel,
  type ChannelSort,
  type VideoPage,
} from '../../../app/youtube';
import {Tabs} from '../../controls';
import {Button, FocusRow} from '../../focus';
import {useSessionModel} from '../../model-context';
import {useTabView} from '../../tab-view';
import {gutter, sheet} from '../../theme';
import {LIST_VIEW_TITLE, ListViewTiles, useListViews, type ListView} from '../lists/tiles';
import {useLive, type Watch} from '../lists/use-live';
import {ChannelTile, COLUMNS, Message, useYouTube, VideoTile} from './parts';

type Show = 'videos' | 'channels' | ListView;
/** The videos read for base, as far as pages of them; or the channels. */
type Shown =
  | {videos: VideoPage; base: string; pages: number; channels?: never}
  | {channels: Channel[]; videos?: never};

const PAGE = 100;
const CHANNEL_SORTS: {sort: ChannelSort; title: string}[] = [
  {sort: 'title', title: 'Title'},
  {sort: 'latest', title: 'Latest video'},
];

export function YouTubeScreen() {
  const app = useSessionModel();
  const youtube = useYouTube(app);
  const [view, setView] = useTabView<'videos' | 'channels'>('view', 'videos');
  const [listView, setListView] = useTabView<ListView | undefined>('list', undefined);
  const lists = useListViews('youtube');
  const [sortAt, setSortAt] = useState({videos: 0, channels: 0});
  const [backwards, setBackwards] = useState({videos: false, channels: false});
  const [unwatched, setUnwatched] = useState(false);
  const sorts = view === 'videos' ? VIDEO_SORTS : CHANNEL_SORTS;
  const sort = sorts[sortAt[view]];
  const reversed = backwards[view];
  const base = `${!!youtube}/${view}/${sort.sort}/${reversed}/${unwatched}`;
  // Pages read of base: another view, sort or filter starts again at its first.
  const [paged, setPaged] = useState({base, pages: 1});
  if (paged.base !== base) setPaged({base, pages: 1});
  const pages = paged.base === base ? paged.pages : 1;
  const {value: data, loaded} = useLive(
    app,
    async (): Promise<Shown | undefined> => {
      if (!youtube) return undefined;
      // Not `cond ? {videos: await …} : {channels: await …}`: the Vega release
      // build turns that into an empty object.
      if (view === 'channels') {
        const channels = await youtube.channels(sort.sort as ChannelSort, reversed);
        return {channels};
      }
      const q = {sort: sort.sort as (typeof VIDEO_SORTS)[number]['sort'], reversed, unwatched};
      // A page read on is appended to those held; any other read reads them all again.
      const held =
        data?.videos && data.base === base && data.pages === pages - 1 ? data.videos : undefined;
      if (held?.next !== undefined) {
        const page = await youtube.videos({...q, limit: PAGE, offset: held.next});
        return {videos: {...page, items: [...held.items, ...page.items]}, base, pages};
      }
      const videos = await youtube.videos({...q, limit: pages * PAGE});
      return {videos, base, pages};
    },
    ['library'],
    `${base}/${pages}`,
    {
      // Channels show unwatched counts; Videos only order or filter by watch state in these two cases.
      watch: (v): Watch => {
        if (view === 'channels' || unwatched || sort.sort === 'played') return 'aggregate';
        // Asked only after this render, when shown is set.
        return v ? (id) => shown.has(id) : undefined;
      },
      patch: async (replica, profileId, v, ids) => {
        if (!v?.videos) return v;
        const items = await patchVideos(replica, profileId, v.videos.items, ids);
        return {...v, videos: {...v.videos, items}};
      },
    },
  );
  const videos = data?.videos;
  const shown = useMemo(() => new Set(videos?.items.map((x) => x.id)), [videos?.items]);
  const channels = data?.channels?.filter((c) => !unwatched || c.unwatchedCount > 0);
  const empty = videos
    ? !videos.items.length && (unwatched ? 'No videos match.' : 'No videos yet.')
    : channels && !channels.length && (unwatched ? 'No channels match.' : 'No channels yet.');
  return (
    <View style={styles.page}>
      <FocusRow style={styles.bar}>
        <Tabs<Show>
          options={[
            {key: 'videos', title: 'Videos'},
            {key: 'channels', title: 'Channels'},
            ...lists.map((v) => ({key: v, title: LIST_VIEW_TITLE[v]})),
          ]}
          selected={listView ?? view}
          preferred="videos"
          onSelect={(key) => {
            if (key === 'videos' || key === 'channels') {
              setListView(undefined);
              setView(key);
            } else setListView(key);
          }}
        />
        <View style={styles.spacer} />
        {listView ? null : (
          <>
            <Button
              title={`Sort: ${sort.title}`}
              hint="Changes the order"
              onPress={() => {
                setSortAt((s) => ({...s, [view]: (s[view] + 1) % sorts.length}));
                setBackwards((b) => ({...b, [view]: false}));
              }}
            />
            <Button
              title={reversed ? 'Order: Reversed' : 'Order: Normal'}
              hint="Reverses the sort"
              onPress={() => setBackwards((b) => ({...b, [view]: !b[view]}))}
            />
            <Button
              title={unwatched ? 'Unwatched only' : 'All'}
              hint="Shows only what is unwatched, or everything"
              onPress={() => setUnwatched((u) => !u)}
            />
          </>
        )}
      </FocusRow>
      {listView ? (
        <ScrollView>
          <ListViewTiles view={listView} kind="youtube" />
        </ScrollView>
      ) : !loaded ? (
        <Message>Loading…</Message>
      ) : empty ? (
        <Message>{empty}</Message>
      ) : videos ? (
        <FlatList
          // Rows, not tiles, with numColumns.
          initialNumToRender={3}
          maxToRenderPerBatch={2}
          windowSize={3}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews
          key="videos"
          data={videos.items}
          numColumns={COLUMNS}
          keyExtractor={(v) => v.id}
          renderItem={({item}) => <VideoTile video={item} />}
          onEndReached={() => videos.next !== undefined && setPaged({base, pages: pages + 1})}
          onEndReachedThreshold={1}
          contentContainerStyle={styles.grid}
          showsVerticalScrollIndicator={false}
        />
      ) : (
        <FlatList
          // Rows, not tiles, with numColumns.
          initialNumToRender={3}
          maxToRenderPerBatch={2}
          windowSize={3}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews
          key="channels"
          data={channels}
          numColumns={COLUMNS}
          keyExtractor={(c) => c.id}
          renderItem={({item}) => <ChannelTile channel={item} />}
          contentContainerStyle={styles.grid}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

const styles = sheet({
  page: {flex: 1},
  bar: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: gutter, paddingVertical: 28},
  spacer: {flex: 1},
  grid: {paddingLeft: gutter, paddingBottom: 80},
});
