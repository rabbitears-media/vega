import React from 'react';
import {Dimensions, Image, View, type StyleProp, type ViewStyle} from 'react-native';
import type {AppModel} from '../../../app/model';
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

const styles = sheet({
  ground: {backgroundColor: colors.raised, overflow: 'hidden', borderRadius: 10},
  image: {width: '100%', height: '100%'},
});
