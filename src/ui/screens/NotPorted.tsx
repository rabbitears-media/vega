import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {colors, type} from '../theme';

/** A screen still to come, holding its place in the shell. */
export const NotPorted = (name: string) =>
  function NotPortedScreen() {
    return (
      <View style={styles.page}>
        <Text style={styles.text}>{`${name} isn’t on Fire TV yet.`}</Text>
      </View>
    );
  };

const styles = StyleSheet.create({
  page: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.ground},
  text: {color: colors.secondary, fontSize: type.heading},
});
