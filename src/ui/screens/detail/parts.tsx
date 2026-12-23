// The pieces the detail pages share: artwork, tiles, rows, the buttons of a
// controls row, and the list that stands in for a page while one is chosen from.
import {artKey} from '@rabbit-ears/core/artwork';
import {color} from '@rabbit-ears/core/data';
import type {WatchStatus} from '@rabbit-ears/core/watched';
import React, {useEffect, type ReactNode} from 'react';
import {
  BackHandler,
  Dimensions,
  FlatList,
  Image,
  ScrollView,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import type {Item} from '../../../app/detail';
import {Focusable, FocusRow} from '../../focus';
import {Icon} from '../../icon';
import type {LucideName} from '../../lucide';
import {Tile as LibraryTile} from '../library/Tile';
import {useModel} from '../../model-context';
import {colors, gutter, type, sheet} from '../../theme';

/** An image the server serves, drawn once it is named. */
export function Art(p: {path?: string; label?: string; style: ViewStyle}) {
  const source = useModel().image(p.path);
  return (
    <View style={[styles.art, p.style]}>
      {source ? (
        <Image source={source} style={styles.fill} aria-label={p.label} resizeMode="cover" />
      ) : null}
    </View>
  );
}

/** The watched fraction along the foot of art, over a dark track. */
export function Bar({value}: {value?: number}) {
  return value ? (
    <View style={styles.track}>
      <View style={[styles.bar, {width: `${Math.min(1, value) * 100}%`}]} />
    </View>
  ) : null;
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
  onPlayKey?: () => void;
  onPress: () => void;
}) {
  return (
    <LibraryTile
      title={p.caption ?? p.item.metadata?.title ?? p.item.parsedTitle}
      line={p.line}
      art={artKey(p.item, p.wide)}
      shape={p.wide ? 'wide' : 'poster'}
      status={p.status}
      progress={p.progress}
      preferred={p.preferred}
      onPlayKey={p.onPlayKey}
      onPress={p.onPress}
    />
  );
}

/** A titled row of things, left to right. */
export function Shelf<T>(p: {
  title: string;
  /** Within a column that spaces its children itself. */
  nested?: boolean;
  data: T[];
  render: (item: T, index: number) => ReactNode;
  idOf: (item: T, index: number) => string;
}) {
  if (!p.data.length) return null;
  return (
    <FocusRow style={p.nested ? undefined : styles.shelf}>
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
    </FocusRow>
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
      style={styles.person}
      onPress={p.onPress}>
      {() => (
        <>
          <Headshot id={p.id} name={p.name} path={p.headshot} size={128} />
          <Text numberOfLines={2} style={styles.caption}>
            {p.name}
          </Text>
          {p.detail ? (
            <Text numberOfLines={2} style={styles.line}>
              {p.detail}
            </Text>
          ) : null}
        </>
      )}
    </Focusable>
  );
}

export function Headshot(p: {id: string; name: string; path?: string; size: number}) {
  const k = Dimensions.get('window').width / 1920;
  return (
    <View
      style={[
        styles.head,
        {
          width: p.size * k,
          height: p.size * k,
          borderRadius: (p.size * k) / 2,
          backgroundColor: color(p.id),
        },
      ]}>
      <Text style={[styles.initial, {fontSize: p.size * k * 0.42}]}>{p.name.slice(0, 1)}</Text>
      <Art path={p.path} style={styles.fillBox} />
    </View>
  );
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
                <View style={styles.choiceTitle}>
                  {r.selected ? (
                    <Icon
                      name="lucide:check"
                      size={type.heading - 6}
                      color={focused ? colors.ground : colors.text}
                    />
                  ) : null}
                  <Text style={[styles.choiceText, focused && styles.choiceTextOn]}>{r.title}</Text>
                </View>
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
export function KeyValue(p: {name: string; children: ReactNode}) {
  return (
    <View style={styles.kv}>
      <Text style={styles.key}>{p.name}</Text>
      <Text style={styles.value}>{p.children}</Text>
    </View>
  );
}

/** The icon names the core package's format line speaks, as the Lucide icons that draw them. */
const FORMAT_ICON: Record<string, LucideName> = {
  tv: 'monitor',
  sun: 'sun',
  vol: 'volume-2',
  cc: 'captions',
};

/** What Play's file offers, each part a dim icon and its words. */
export function FormatLine(p: {parts: {icon: string; text: string}[]}) {
  return (
    <View style={styles.format}>
      {p.parts.map((part) => (
        <View key={part.icon} style={styles.formatPart}>
          <Icon name={`lucide:${FORMAT_ICON[part.icon]}`} size={32} color={colors.dim} />
          <Text style={styles.formatText}>{part.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** A rating as a small outlined badge. */
export function RatingBadge(p: {text: string}) {
  return <Text style={styles.badge}>{p.text}</Text>;
}

export function Message(p: {text: string}) {
  return <Text style={styles.message}>{p.text}</Text>;
}

export const layout = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  content: {paddingHorizontal: gutter, paddingTop: 92, paddingBottom: 120},
  head: {flexDirection: 'row'},
  info: {flex: 1, marginLeft: 64, gap: 28},
  infoEpisode: {flex: 1, marginLeft: 56, gap: 28, maxWidth: 1040},
  titles: {gap: 12},
  titleRow: {flexDirection: 'row', alignItems: 'center', gap: 20},
  title: {color: colors.text, fontSize: 72, lineHeight: 88, fontWeight: '500', flexShrink: 1},
  name: {color: colors.text, fontSize: 56, lineHeight: 68},
  meta: {gap: 8},
  facts: {color: colors.dim, fontSize: type.body, lineHeight: 40},
  left: {color: colors.accent, fontSize: type.body, lineHeight: 40, fontWeight: '500'},
  overview: {color: colors.secondary, fontSize: 30, lineHeight: 44},
  controls: {flexDirection: 'row', alignItems: 'center'},
  span: {color: colors.secondary, fontSize: 26, flexShrink: 1, marginRight: 24},
  spanStacked: {marginRight: 0, textAlign: 'center'},
  alignCenter: {alignItems: 'center'},
  justifyCenter: {justifyContent: 'center'},
  textCenter: {textAlign: 'center'},
  eyebrow: {flexDirection: 'row', flexWrap: 'wrap'},
  link: {color: colors.accent, fontSize: type.body, fontWeight: '500'},
  linkLift: {transform: [{scale: 1.04}]},
  linkPad: {paddingVertical: 4, paddingRight: 12},
  row: {flexDirection: 'row'},
  side: {marginRight: 48},
  // Hugs the poster so its progress bar sits on the poster, not at the foot of a taller info column.
  art: {alignSelf: 'flex-start'},
  poster: {width: 480, height: 720, borderRadius: 32},
  posterShow: {width: 400, height: 600, borderRadius: 24},
  posterSmall: {width: 260, height: 390, borderRadius: 32},
  posterCollection: {width: 320, height: 480, borderRadius: 24},
  still: {width: 560, height: 316, borderRadius: 32},
  rowStill: {width: 352, height: 198, borderRadius: 16},
  rowArt: {width: 96, height: 96, borderRadius: 12},
  centered: {alignItems: 'center', gap: 20, marginBottom: 32},
  stack: {gap: 24, marginBottom: 24},
  stackedRows: {gap: 8},
  stackedRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center'},
  mediaRow: {flexDirection: 'row', alignItems: 'center', gap: 24, padding: 12, borderRadius: 24},
  mediaText: {flex: 1},
  seasonPage: {paddingHorizontal: gutter, paddingTop: 92},
  seasonLeft: {width: 680, marginRight: 68},
  seasonLeftContent: {paddingBottom: 100, gap: 32, alignItems: 'center'},
  episodes: {flex: 1},
  episodesContent: {paddingVertical: 28, paddingHorizontal: 28},
  episodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 24,
    borderRadius: 24,
    marginBottom: 8,
  },
  episodeCurrent: {backgroundColor: colors.raised},
  episodeOn: {backgroundColor: colors.focus, transform: [{scale: 1.03}]},
  episodeText: {flex: 1, marginLeft: 24, justifyContent: 'center'},
  episodeTitle: {color: colors.text, fontSize: 34, fontWeight: '500'},
  episodeLine: {color: colors.dim, fontSize: 24},
  episodeLineOn: {color: 'rgba(28,28,30,0.7)'},
  episodeTextOn: {color: colors.ground},
  rows: {gap: 8},
});

const styles = sheet({
  art: {backgroundColor: colors.raised, overflow: 'hidden'},
  fill: {width: '100%', height: '100%'},
  fillBox: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0},
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 8,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  bar: {height: 8, backgroundColor: colors.accent},
  caption: {color: colors.text, fontSize: 24, fontWeight: '500', lineHeight: 32, marginTop: 12},
  line: {color: colors.dim, fontSize: 24, lineHeight: 32},
  shelf: {marginTop: 32},
  shelfTitle: {color: colors.text, fontSize: 32, fontWeight: '500', marginBottom: 12},
  person: {width: 224, marginRight: 40, alignItems: 'center'},
  head: {overflow: 'hidden', alignItems: 'center', justifyContent: 'center'},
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
  choiceTitle: {flexDirection: 'row', alignItems: 'center', gap: 12},
  choiceText: {color: colors.text, fontSize: type.heading - 6, fontWeight: '600'},
  choiceTextOn: {color: colors.ground},
  kv: {flexDirection: 'row', paddingVertical: 8},
  key: {color: colors.dim, fontSize: type.body, lineHeight: 42, width: 154},
  value: {color: colors.text, fontSize: type.body, lineHeight: 42, flexShrink: 1},
  format: {flexDirection: 'row', flexWrap: 'wrap', gap: 24},
  formatPart: {flexDirection: 'row', alignItems: 'center', gap: 8},
  formatText: {color: colors.dim, fontSize: 26},
  badge: {
    color: colors.dim,
    fontSize: 22,
    borderWidth: 2,
    borderColor: colors.dim,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  message: {color: colors.secondary, fontSize: type.heading, margin: gutter},
});
