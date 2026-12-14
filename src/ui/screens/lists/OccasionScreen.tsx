// One occasion: every title the profile may browse in it, under its name and
// over its colors.
import React, {useState} from 'react';
import {FlatList, Text, View} from 'react-native';
import {readOccasion, readOccasionTitles, type OccasionTitle} from '../../../app/lists';
import {Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import type {Params} from '../../routes';
import {colors, gutter, type, sheet} from '../../theme';
import {Art, px} from './art';
import {useLive} from './use-live';

const PAGE = 200;
const COLUMNS = 6;

export function OccasionScreen({params}: {params: Params}) {
  const model = useModel();
  const nav = useNav();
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
    ['library', 'watched'],
    `${id}/${pages}`,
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
        initialNumToRender={12}
        windowSize={5}
        removeClippedSubviews
        maxToRenderPerBatch={12}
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
          <Tile
            title={item}
            preferred={index === 0}
            onPress={() => nav.push({name: 'detail', params: {id: item.id}})}
          />
        )}
      />
    </View>
  );
}

function Tile(p: {title: OccasionTitle; preferred: boolean; onPress: () => void}) {
  const model = useModel();
  const {title} = p;
  return (
    <Focusable
      preferred={p.preferred}
      label={title.title}
      hint="Opens it"
      style={styles.tile}
      focusedStyle={styles.tileFocused}
      onPress={p.onPress}>
      {(focused) => (
        <>
          <Art
            model={model}
            url={title.posterUrl}
            style={[styles.poster, focused && styles.posterFocused]}>
            {title.status === 'unwatched' ? <View style={styles.unwatched} /> : null}
            {title.progress ? (
              <View style={styles.bar}>
                <View style={[styles.barFill, {width: `${title.progress * 100}%`}]} />
              </View>
            ) : null}
          </Art>
          <Text numberOfLines={1} style={[styles.caption, focused && styles.captionFocused]}>
            {title.title}
          </Text>
        </>
      )}
    </Focusable>
  );
}

/** Three soft pools of the occasion's colors behind everything; none keeps the ground plain. */
function Wash({colors: tints}: {colors: string[]}) {
  if (tints.length !== 3) return null;
  const pools = [
    {left: px(-300), top: px(-300)},
    {right: px(-300), top: px(-200)},
    {left: px(500), bottom: px(-500)},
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
  content: {paddingLeft: gutter, paddingTop: 100, paddingBottom: 80},
  name: {color: colors.text, fontSize: 80, fontWeight: '700', marginBottom: 40},
  empty: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  tile: {width: 220, marginRight: 28, marginBottom: 36},
  tileFocused: {},
  poster: {width: 220, height: 330, borderWidth: 4, borderColor: 'transparent'},
  posterFocused: {borderColor: colors.focus},
  caption: {color: colors.secondary, fontSize: type.small, marginTop: 10},
  captionFocused: {color: colors.text},
  unwatched: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.accent,
  },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 8,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  barFill: {height: 8, backgroundColor: colors.accent},
});
