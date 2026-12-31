// One occasion: every title the profile may browse in it, under its name and
// over its colors.
import React, {useState} from 'react';
import {FlatList, Text, View} from 'react-native';
import {readOccasion, readOccasionTitles} from '../../../app/lists';
import {useSessionModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
import type {Params} from '../../routes';
import {colors, gutter, scale, type, sheet} from '../../theme';
import {Tile} from '../library/Tile';
import {useLive} from './use-live';

const PAGE = 200;
const COLUMNS = 6;

export function OccasionScreen({params}: {params: Params}) {
  const model = useSessionModel();
  const nav = useNav();
  const plays = usePlayKey();
  const id = params.id;
  const [pages, setPages] = useState(1);
  const {value} = useLive(
    model,
    async (replica, profileId) => {
      const occasion = await readOccasion(replica, id);
      if (!occasion) return null;
      // A page more is read with the ones shown, so one change draws them all again.
      const titles = await readOccasionTitles(replica, profileId, id, pages * PAGE, 0);
      return {occasion, titles};
    },
    ['library'],
    `${id}/${pages}`,
    {
      watch: (v) => {
        const shown = new Set(v?.titles.map((t) => t.id));
        return v ? (item) => shown.has(item) : undefined;
      },
    },
  );
  if (value === undefined) return <Text style={styles.empty}>Loading…</Text>;
  if (value === null) return <Text style={styles.empty}>This occasion isn’t available.</Text>;
  const {occasion, titles} = value;
  return (
    <View style={styles.page}>
      <Wash colors={occasion.colors} />
      <FlatList
        data={titles}
        numColumns={COLUMNS}
        keyExtractor={(t) => t.id}
        contentContainerStyle={styles.content}
        // Rows, not tiles, with numColumns.
        initialNumToRender={3}
        windowSize={5}
        removeClippedSubviews
        maxToRenderPerBatch={2}
        updateCellsBatchingPeriod={50}
        onEndReachedThreshold={1}
        onEndReached={() => titles.length >= pages * PAGE && setPages((n) => n + 1)}
        ListHeaderComponent={
          <Text numberOfLines={2} style={styles.name}>
            {occasion.name}
          </Text>
        }
        ListEmptyComponent={<Text style={styles.empty}>Nothing in this occasion yet.</Text>}
        renderItem={({item, index}) => (
          <View style={styles.cell}>
            <Tile
              title={item.title}
              line={item.line}
              art={item.posterUrl}
              step={item.step}
              progress={item.progress}
              preferred={index === 0}
              onPlayKey={plays.title(item.id)}
              onPress={() => nav.push({name: 'detail', params: {id: item.id}})}
            />
          </View>
        )}
      />
    </View>
  );
}

/** Three soft pools of the occasion's colors behind everything; none keeps the ground plain. */
function Wash({colors: tints}: {colors: string[]}) {
  if (tints.length !== 3) return null;
  const pools = [
    {left: scale(-300), top: scale(-300)},
    {right: scale(-300), top: scale(-200)},
    {left: scale(500), bottom: scale(-500)},
  ];
  return (
    <View pointerEvents="none" style={styles.wash}>
      {pools.map((at, i) => (
        <View key={i} style={[styles.pool, at, {backgroundColor: tints[i]}]} />
      ))}
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  wash: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden'},
  pool: {position: 'absolute', width: 1100, height: 1100, borderRadius: 550, opacity: 0.22},
  content: {paddingLeft: gutter, paddingTop: 80, paddingBottom: 80},
  name: {color: colors.text, fontSize: 48, fontWeight: '700', lineHeight: 60, marginBottom: 32},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  cell: {marginBottom: 36},
});
