// The YouTube tab: every video the profile may browse, or its channels.
import React, {useState} from 'react';
import {FlatList, ScrollView, View} from 'react-native';
import {patchVideos, VIDEO_SORTS, type ChannelSort} from '../../../app/youtube';
import {Tabs} from '../../controls';
import {Button, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {useTabView} from '../../tab-view';
import {gutter, sheet} from '../../theme';
import {LIST_VIEW_TITLE, ListViewTiles, useListViews, type ListView} from '../lists/tiles';
import {useLive} from '../lists/use-live';
import {ChannelTile, COLUMNS, Message, useYouTube, VideoTile} from './parts';

type Show = 'videos' | 'channels' | ListView;

const PAGE = 100;
const CHANNEL_SORTS: {sort: ChannelSort; title: string}[] = [
  {sort: 'title', title: 'Title'},
  {sort: 'latest', title: 'Latest video'},
];

export function YouTubeScreen() {
  const app = useModel();
  const youtube = useYouTube(app);
  const [view, setView] = useTabView<'videos' | 'channels'>('view', 'videos');
  const [listView, setListView] = useTabView<ListView | undefined>('list', undefined);
  const lists = useListViews('youtube');
  const [sortAt, setSortAt] = useState({videos: 0, channels: 0});
  const [unwatched, setUnwatched] = useState(false);
  const [want, setWant] = useState(PAGE);
  const sorts = view === 'videos' ? VIDEO_SORTS : CHANNEL_SORTS;
  const sort = sorts[sortAt[view]];
  const {value: data, loaded} = useLive(
    app,
    async () => {
      if (!youtube) return undefined;
      // Not `cond ? {videos: await …} : {channels: await …}`: the Vega release
      // build turns that into an empty object.
      if (view === 'channels') {
        const channels = await youtube.channels(sort.sort as ChannelSort);
        return {channels};
      }
      const videos = await youtube.videos({
        sort: sort.sort as (typeof VIDEO_SORTS)[number]['sort'],
        unwatched,
        limit: want,
      });
      return {videos};
    },
    ['library', 'favorites'],
    `${!!youtube}/${view}/${sort.sort}/${unwatched}/${want}`,
    {
      // Channels show unwatched counts; Videos only order or filter by watch state in these two cases.
      watch: (v) => {
        if (view === 'channels' || unwatched || sort.sort === 'played') return 'aggregate';
        const shown = new Set(v?.videos?.items.map((x) => x.id));
        return v ? (id) => shown.has(id) : undefined;
      },
      patch: async (replica, profileId, v, ids) => {
        if (!v?.videos) return v;
        const items = await patchVideos(replica, profileId, v.videos.items, ids);
        return {videos: {...v.videos, items}};
      },
    },
  );
  const videos = data?.videos;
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
              onPress={() => setSortAt((s) => ({...s, [view]: (s[view] + 1) % sorts.length}))}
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
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={3}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews
          key="videos"
          data={videos.items}
          numColumns={COLUMNS}
          keyExtractor={(v) => v.id}
          renderItem={({item}) => <VideoTile video={item} />}
          onEndReached={() => videos.next !== undefined && setWant((n) => n + PAGE)}
          onEndReachedThreshold={1}
          contentContainerStyle={styles.grid}
          showsVerticalScrollIndicator={false}
        />
      ) : (
        <FlatList
          initialNumToRender={8}
          maxToRenderPerBatch={8}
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
