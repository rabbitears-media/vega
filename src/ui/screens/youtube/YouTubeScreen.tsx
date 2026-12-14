// The YouTube tab: every video the profile may browse, or its channels.
import React, {useState} from 'react';
import {FlatList, View} from 'react-native';
import {VIDEO_SORTS, type ChannelSort} from '../../../app/youtube';
import {Button} from '../../focus';
import {useModel} from '../../model-context';
import {gutter, sheet} from '../../theme';
import {ChannelTile, Chip, COLUMNS, Message, useLive, useYouTube, VideoTile} from './parts';

const PAGE = 100;
const CHANNEL_SORTS: {sort: ChannelSort; title: string}[] = [
  {sort: 'title', title: 'Title'},
  {sort: 'latest', title: 'Latest video'},
];

export function YouTubeScreen() {
  const app = useModel();
  const youtube = useYouTube(app);
  const [view, setView] = useState<'videos' | 'channels'>('videos');
  const [sortAt, setSortAt] = useState({videos: 0, channels: 0});
  const [unwatched, setUnwatched] = useState(false);
  const [want, setWant] = useState(PAGE);
  const sorts = view === 'videos' ? VIDEO_SORTS : CHANNEL_SORTS;
  const sort = sorts[sortAt[view]];
  const {data, loaded} = useLive(
    app,
    async () => {
      if (!youtube) return undefined;
      return view === 'videos'
        ? {
            videos: await youtube.videos({
              sort: sort.sort as (typeof VIDEO_SORTS)[number]['sort'],
              unwatched,
              limit: want,
            }),
          }
        : {channels: await youtube.channels(sort.sort as ChannelSort)};
    },
    [youtube, view, sort.sort, unwatched, want],
  );
  const videos = data?.videos;
  const channels = data?.channels?.filter((c) => !unwatched || c.unwatchedCount > 0);
  const empty = videos
    ? !videos.items.length && (unwatched ? 'No videos match.' : 'No videos yet.')
    : channels && !channels.length && (unwatched ? 'No channels match.' : 'No channels yet.');
  return (
    <View style={styles.page}>
      <View style={styles.bar}>
        <Chip
          title="Videos"
          active={view === 'videos'}
          preferred
          onPress={() => setView('videos')}
        />
        <Chip title="Channels" active={view === 'channels'} onPress={() => setView('channels')} />
        <View style={styles.spacer} />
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
      </View>
      {!loaded ? (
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
