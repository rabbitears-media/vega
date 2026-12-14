// Where the platform draws the picture: the surface handle it creates goes to
// the output, which hands it to each media element it makes.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {KeplerVideoSurfaceView} from '@amazon-devices/react-native-w3cmedia';
import React from 'react';
import {StyleSheet} from 'react-native';
import type {W3cOutput} from '../../../player/w3c';

export function VideoSurface({output}: {output: W3cOutput}) {
  return (
    <KeplerVideoSurfaceView
      style={StyleSheet.absoluteFill}
      onSurfaceViewCreated={(h: string) => output.setSurface(h)}
      onSurfaceViewDestroyed={(h: string) => output.clearSurface(h)}
    />
  );
}
