import React, {type ReactNode} from 'react';
import {Text, View} from 'react-native';
import {Icon, Logo} from '../icon';
import {colors, gutter, type, sheet} from '../theme';

/** The brand mark and the server's name, atop a signed-out screen; `plain` marks a server without TLS. */
export function Brand(p: {name?: string; plain?: boolean}) {
  return (
    <View style={styles.brand}>
      <Logo size={48} />
      <Text style={styles.brandName} numberOfLines={1}>
        {p.name || 'Rabbit Ears'}
      </Text>
      {p.plain ? (
        <View style={styles.tag}>
          <Icon name="lucide:lock-open-filled" size={24} color={colors.error} />
          <Text style={styles.tagText}>Not encrypted</Text>
        </View>
      ) : null}
    </View>
  );
}

/** A full-screen page under the brand, as the sign-in steps are; `large` sets the title as a screen's own. */
export function Page(p: {
  title: string;
  name?: string;
  plain?: boolean;
  large?: boolean;
  children?: ReactNode;
  error?: string;
}) {
  return (
    <View style={styles.page}>
      <Brand name={p.name} plain={p.plain} />
      <Text style={p.large ? styles.large : styles.title}>{p.title}</Text>
      {p.children}
      {p.error ? <Text style={styles.error}>{p.error}</Text> : null}
    </View>
  );
}

/** A caption above a field. */
export function FieldLabel(p: {text: string}) {
  return <Text style={pageStyles.label}>{p.text}</Text>;
}

export const pageStyles = sheet({
  body: {color: colors.secondary, fontSize: type.body, marginTop: 24},
  row: {flexDirection: 'row', marginTop: 40},
  label: {color: colors.dim, fontSize: type.small, marginTop: 28},
  input: {
    marginTop: 8,
    width: 960,
    fontSize: type.body,
    color: colors.text,
    borderRadius: 12,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.38)',
    paddingHorizontal: 28,
    paddingVertical: 20,
  },
});

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 60},
  brand: {flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 40},
  brandName: {color: colors.text, fontSize: type.body, fontWeight: '700'},
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,107,107,0.12)',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  tagText: {color: colors.error, fontSize: 24, fontWeight: '700'},
  large: {color: colors.text, fontSize: 80, fontWeight: '700'},
  title: {color: colors.text, fontSize: 48, fontWeight: '700'},
  error: {color: colors.error, fontSize: type.body, marginTop: 32},
});
