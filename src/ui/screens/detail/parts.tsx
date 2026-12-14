// The pieces the detail pages share: artwork, tiles, rows, the buttons of a
// controls row, and the list that stands in for a page while one is chosen from.
import {artKey} from '@rabbit-ears/core/artwork';
import {color} from '@rabbit-ears/core/data';
import type {WatchStatus} from '@rabbit-ears/core/watched';
import React, {useEffect, type ReactNode} from 'react';
import {BackHandler, FlatList, Image, ScrollView, Text, View, type ViewStyle} from 'react-native';
import type {Item} from '../../../app/detail';
import {toggled} from '../../../app/watch';
import {Button, Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {colors, gutter, type, sheet} from '../../theme';

/** An image the server serves, drawn once it is named. */
export function Art(p: {path?: string; label?: string; style: ViewStyle}) {
  const model = useModel();
  return (
    <View style={[styles.art, p.style]}>
      {p.path ? (
        <Image
          source={{uri: model.url(p.path), headers: model.auth}}
          style={styles.fill}
          aria-label={p.label}
          resizeMode="cover"
        />
      ) : null}
    </View>
  );
}

/** A tile's or row's corner mark: a full dot while unwatched, a ring while partly watched, none once watched. */
export function Dot({status}: {status: WatchStatus}) {
  if (status === 'watched') return null;
  return (
    <View
      aria-label={status === 'partial' ? 'Partly watched' : 'Unwatched'}
      style={[styles.dot, status === 'partial' && styles.dotRing]}
    />
  );
}

export function Bar({value}: {value?: number}) {
  return value ? <View style={[styles.bar, {width: `${Math.min(1, value) * 100}%`}]} /> : null;
}

/** A poster or still that opens something; its caption lines sit beneath. */
export function Tile(p: {
  item: Item;
  caption?: string;
  line?: string;
  status?: WatchStatus;
  progress?: number;
  wide?: boolean;
  preferred?: boolean;
  onPress: () => void;
}) {
  const label = p.caption ?? p.item.metadata?.title ?? p.item.parsedTitle;
  return (
    <Focusable
      preferred={p.preferred}
      label={label}
      hint="Opens it"
      focusedStyle={styles.none}
      style={[styles.tile, p.wide && styles.tileWide]}
      onPress={p.onPress}>
      {(focused) => (
        <>
          <View style={[styles.poster, p.wide && styles.posterWide, focused && styles.focused]}>
            <Art path={artKey(p.item, p.wide)} style={styles.fillBox} />
            {p.status ? <Dot status={p.status} /> : null}
            <Bar value={p.progress} />
          </View>
          <Text numberOfLines={1} style={[styles.caption, focused && styles.captionOn]}>
            {label}
          </Text>
          {p.line ? (
            <Text numberOfLines={1} style={styles.line}>
              {p.line}
            </Text>
          ) : null}
        </>
      )}
    </Focusable>
  );
}

/** A titled row of things, left to right. */
export function Shelf<T>(p: {
  title: string;
  data: T[];
  render: (item: T, index: number) => ReactNode;
  idOf: (item: T, index: number) => string;
}) {
  if (!p.data.length) return null;
  return (
    <View style={styles.shelf}>
      <Text style={styles.shelfTitle}>{p.title}</Text>
      <FlatList
        horizontal
        data={p.data}
        keyExtractor={p.idOf}
        renderItem={({item, index}) => <>{p.render(item, index)}</>}
        showsHorizontalScrollIndicator={false}
        initialNumToRender={8}
        windowSize={3}
        removeClippedSubviews
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
      />
    </View>
  );
}

/** A person: their headshot, or their initial on a color the server's palette gives, with name and role beneath. */
export function Circle(p: {
  id: string;
  name: string;
  detail?: string;
  headshot?: string;
  onPress: () => void;
}) {
  return (
    <Focusable
      label={p.detail ? `${p.name}, ${p.detail}` : p.name}
      hint="Opens their titles"
      focusedStyle={styles.none}
      style={styles.person}
      onPress={p.onPress}>
      {(focused) => (
        <>
          <Headshot id={p.id} name={p.name} path={p.headshot} size={104} focused={focused} />
          <Text numberOfLines={1} style={[styles.caption, focused && styles.captionOn]}>
            {p.name}
          </Text>
          {p.detail ? (
            <Text numberOfLines={1} style={styles.line}>
              {p.detail}
            </Text>
          ) : null}
        </>
      )}
    </Focusable>
  );
}

export function Headshot(p: {
  id: string;
  name: string;
  path?: string;
  size: number;
  focused?: boolean;
}) {
  return (
    <View
      style={[
        styles.head,
        {width: p.size, height: p.size, borderRadius: p.size / 2, backgroundColor: color(p.id)},
        p.focused && styles.focused,
      ]}>
      <Text style={[styles.initial, {fontSize: p.size * 0.42}]}>{p.name.slice(0, 1)}</Text>
      <Art path={p.path} style={styles.fillBox} />
    </View>
  );
}

/** The watched toggle: names what it sets. */
export function WatchedButton(p: {status: WatchStatus; onPress: (watched: boolean) => void}) {
  return (
    <Button
      title={p.status === 'watched' ? 'Mark as unwatched' : 'Mark as watched'}
      onPress={() => p.onPress(toggled(p.status))}
    />
  );
}

export function FavoriteButton(p: {on: boolean; onPress: (on: boolean) => void}) {
  return <Button title={p.on ? 'Unfavorite' : 'Favorite'} onPress={() => p.onPress(!p.on)} />;
}

export interface ChoiceRow {
  key: string;
  title: string;
  detail?: string;
  selected?: boolean;
  /** A heading is read and never chosen. */
  heading?: boolean;
  indent?: boolean;
  onPress?: () => void;
}

/** Rows the remote moves through, with Back to close them; it stands in for the page while it shows. */
export function Choices(p: {
  title: string;
  rows: ChoiceRow[];
  onClose: () => void;
  children?: ReactNode;
}) {
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      p.onClose();
      return true;
    });
    return () => sub.remove();
  }, [p]);
  let first = true;
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.choices}>
      <Text style={styles.heading}>{p.title}</Text>
      {p.rows.map((r) => {
        if (r.heading)
          return (
            <Text key={r.key} style={styles.sub}>
              {r.title}
            </Text>
          );
        const preferred = first;
        first = false;
        return (
          <Focusable
            key={r.key}
            preferred={preferred}
            label={r.title}
            hint="Chooses it"
            focusedStyle={styles.rowOn}
            style={[styles.choice, r.indent && styles.indent]}
            onPress={r.onPress}>
            {(focused) => (
              <View style={styles.choiceLine}>
                <Text style={[styles.choiceText, focused && styles.choiceTextOn]}>
                  {r.selected ? '✓  ' : ''}
                  {r.title}
                </Text>
                {r.detail ? <Text style={styles.line}>{r.detail}</Text> : null}
              </View>
            )}
          </Focusable>
        );
      })}
      {p.children}
    </ScrollView>
  );
}

/** A line of the page: the dim key and its value. */
export function KeyValue(p: {name: string; value: string}) {
  return (
    <View style={styles.kv}>
      <Text style={styles.key}>{p.name}</Text>
      <Text style={styles.value}>{p.value}</Text>
    </View>
  );
}

export function Message(p: {text: string}) {
  return <Text style={styles.message}>{p.text}</Text>;
}

export const layout = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  content: {paddingHorizontal: gutter, paddingTop: 80, paddingBottom: 120},
  head: {flexDirection: 'row'},
  info: {flex: 1, marginLeft: 56},
  title: {color: colors.text, fontSize: 64, fontWeight: '700'},
  facts: {color: colors.secondary, fontSize: type.body, marginTop: 12},
  amber: {color: colors.accent},
  rating: {color: colors.secondary, fontSize: type.small, marginTop: 8},
  overview: {color: colors.secondary, fontSize: type.body, marginTop: 28},
  controls: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 32},
  span: {color: colors.secondary, fontSize: type.body, marginRight: 20, flexShrink: 1},
  eyebrow: {flexDirection: 'row', marginBottom: 6},
  link: {color: colors.secondary, fontSize: type.body, fontWeight: '600'},
  linkOn: {color: colors.focus},
  linkPad: {paddingVertical: 4, paddingRight: 12},
  row: {flexDirection: 'row'},
  side: {marginRight: 48},
  gapTop: {marginTop: 30},
  gapTopSmall: {marginTop: 26},
  gapBottom: {marginBottom: 40},
  headGap: {marginBottom: 50},
  headCentered: {marginBottom: 50, alignItems: 'center'},
  poster: {width: 400, height: 600, borderRadius: 16},
  posterSmall: {width: 280, height: 420, borderRadius: 16},
  posterCollection: {width: 300, height: 450, borderRadius: 16},
  still: {width: 560, height: 315, borderRadius: 16},
  rowStill: {width: 240, height: 135, borderRadius: 12},
  seasonPage: {paddingHorizontal: 96, paddingTop: 80},
  seasonLeft: {width: 900},
  seasonLeftContent: {paddingBottom: 100},
  episodes: {flex: 1},
  episodesContent: {paddingVertical: 20, paddingLeft: 40},
  episodeRow: {flexDirection: 'row', padding: 14, borderRadius: 16, marginBottom: 20},
  episodeOn: {backgroundColor: '#2a2a35'},
  episodeText: {flex: 1, marginLeft: 28, justifyContent: 'center'},
  episodeTitle: {color: colors.text, fontSize: 32, fontWeight: '700'},
});

const styles = sheet({
  none: {},
  art: {backgroundColor: colors.raised, overflow: 'hidden'},
  fill: {width: '100%', height: '100%'},
  fillBox: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0},
  dot: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.accent,
    borderWidth: 3,
    borderColor: 'rgba(0,0,0,0.35)',
  },
  dotRing: {backgroundColor: 'transparent', borderColor: colors.accent},
  bar: {position: 'absolute', left: 0, bottom: 0, height: 8, backgroundColor: colors.accent},
  tile: {width: 220, marginRight: 28},
  tileWide: {width: 400},
  poster: {
    width: 220,
    height: 330,
    borderRadius: 10,
    backgroundColor: colors.raised,
    overflow: 'hidden',
    borderWidth: 4,
    borderColor: 'transparent',
  },
  posterWide: {width: 400, height: 225},
  focused: {borderColor: colors.focus},
  caption: {color: colors.secondary, fontSize: type.small, marginTop: 10},
  captionOn: {color: colors.text},
  line: {color: colors.secondary, fontSize: type.small, marginTop: 2},
  shelf: {marginTop: 44},
  shelfTitle: {color: colors.text, fontSize: type.heading, fontWeight: '600', marginBottom: 16},
  person: {width: 212, marginRight: 28},
  head: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    borderColor: 'transparent',
  },
  initial: {color: colors.text, fontWeight: '700'},
  page: {flex: 1, backgroundColor: colors.ground},
  choices: {paddingHorizontal: gutter + 24, paddingTop: 100, paddingBottom: 100, width: 1100},
  heading: {color: colors.text, fontSize: type.title, fontWeight: '700', marginBottom: 32},
  sub: {
    color: colors.secondary,
    fontSize: type.body,
    fontWeight: '700',
    marginTop: 28,
    marginBottom: 8,
  },
  choice: {paddingHorizontal: 26, paddingVertical: 14, borderRadius: 14},
  indent: {marginLeft: 40},
  rowOn: {backgroundColor: colors.focus},
  choiceLine: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  choiceText: {color: colors.text, fontSize: type.heading - 6, fontWeight: '600'},
  choiceTextOn: {color: colors.ground},
  kv: {flexDirection: 'row', marginTop: 12},
  key: {color: colors.secondary, fontSize: type.body, width: 164},
  value: {color: colors.text, fontSize: type.body, flexShrink: 1},
  message: {color: colors.secondary, fontSize: type.heading, margin: gutter},
});
