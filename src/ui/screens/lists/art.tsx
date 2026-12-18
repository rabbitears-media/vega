import React from 'react';
import {Dimensions, Image, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import type {AppModel} from '../../../app/model';
import {Logo} from '../../icon';
import {colors, sheet} from '../../theme';

/** A size given at 1920×1080, scaled to the window as sheet() scales a style's. */
export const px = (n: number) => (n * Dimensions.get('window').width) / 1920;

/** An image the server serves at `url`, over a placeholder ground while there is none. */
export function Art(p: {
  model: AppModel;
  url?: string;
  style: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const source = p.model.image(p.url);
  return (
    <View style={[styles.ground, p.style]}>
      {source ? (
        <Image source={source} style={styles.image} aria-hidden resizeMode="cover" />
      ) : null}
      {p.children}
    </View>
  );
}

/** What a station's art shows while it has none: the mark over its name, filling the art. */
export function StationIdentity(p: {name: string; big?: boolean}) {
  return (
    <View style={styles.identity}>
      <Logo size={p.big ? 144 : 56} />
      <Text numberOfLines={2} style={[styles.name, p.big && styles.nameBig]}>
        {p.name}
      </Text>
    </View>
  );
}

const styles = sheet({
  ground: {backgroundColor: colors.raised, overflow: 'hidden', borderRadius: 16},
  image: {width: '100%', height: '100%'},
  identity: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    gap: 12,
  },
  name: {color: colors.text, fontSize: 26, fontWeight: '700', textAlign: 'center'},
  nameBig: {fontSize: 64},
});
