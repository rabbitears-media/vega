import React, {type ReactNode} from 'react';
import {Text, View} from 'react-native';
import {colors, gutter, type, sheet} from '../theme';

/** A full-screen page with a title, as the sign-in steps are. */
export function Page(p: {title: string; children?: ReactNode; error?: string}) {
  return (
    <View style={styles.page}>
      <Text style={styles.title}>{p.title}</Text>
      {p.children}
      {p.error ? <Text style={styles.error}>{p.error}</Text> : null}
    </View>
  );
}

export const pageStyles = sheet({
  body: {color: colors.secondary, fontSize: type.body, marginTop: 24},
  row: {flexDirection: 'row', marginTop: 48},
  input: {
    marginTop: 40,
    width: 900,
    fontSize: type.heading,
    color: colors.text,
    backgroundColor: colors.raised,
    borderRadius: 12,
    borderWidth: 4,
    borderColor: 'transparent',
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
});

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter + 24, paddingTop: 120},
  title: {color: colors.text, fontSize: type.title, fontWeight: '700'},
  error: {color: colors.error, fontSize: type.body, marginTop: 32},
});
