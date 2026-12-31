// After a password sign-in of an adult in several households: which one this
// Fire TV shows. Focus starts on their own; picking a row continues.
import type {Schemas} from '@rabbit-ears/core';
import React, {useState} from 'react';
import {Text, View} from 'react-native';
import {Focusable} from '../../focus';
import {Icon} from '../../icon';
import {colors, gutter, type, sheet} from '../../theme';
import {Brand} from '../Page';
import {detailColor} from './parts';

export function HouseholdChoiceScreen(p: {
  /** The adult's households, their own first. */
  households: Schemas['HouseholdChoice'][];
  /** The server's name, and whether it answers only plain http, for the brand. */
  name?: string;
  plain?: boolean;
  /** Puts the device in one; a refusal is shown here and the choice stays. */
  choose: (household: Schemas['HouseholdChoice']) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pick = async (h: Schemas['HouseholdChoice']) => {
    setBusy(true);
    setError(undefined);
    try {
      await p.choose(h);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <View style={styles.page}>
      <View style={styles.brand}>
        <Brand name={p.name} plain={p.plain} />
      </View>
      <Text style={styles.title}>Which household is this Fire TV in?</Text>
      <View style={styles.list}>
        {p.households.map((h, i) => (
          <Focusable
            key={h.id}
            testID={`household-${h.id}`}
            label={`${h.name}, ${i === 0 ? 'yours' : 'visiting'}`}
            hint="Puts this Fire TV in it"
            preferred={i === 0}
            disabled={busy}
            onPress={() => pick(h)}
            style={[styles.row, busy && styles.busy]}
            focusedStyle={styles.rowFocused}>
            {(focused) => (
              <>
                <Icon name="house" size={44} color={focused ? colors.ground : colors.text} />
                <View style={styles.text}>
                  <Text style={[styles.name, focused && styles.onLight]}>{h.name}</Text>
                  <Text style={[styles.sub, {color: detailColor(focused, colors.dim)}]}>
                    {i === 0 ? 'Yours' : 'Visiting'}
                  </Text>
                </View>
              </>
            )}
          </Focusable>
        ))}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Text style={styles.note}>Your choice will be remembered on this Fire TV.</Text>
    </View>
  );
}

const styles = sheet({
  page: {
    flex: 1,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: gutter,
    gap: 32,
  },
  brand: {position: 'absolute', top: 60, left: 80},
  title: {color: colors.text, fontSize: type.title, fontWeight: '700', textAlign: 'center'},
  list: {width: 960, gap: 24},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 34,
    paddingHorizontal: 34,
    paddingVertical: 24,
    borderRadius: 20,
    backgroundColor: colors.tonal,
  },
  rowFocused: {backgroundColor: colors.focus, transform: [{scale: 1.06}]},
  busy: {opacity: 0.38},
  text: {flex: 1},
  name: {color: colors.text, fontSize: type.body, fontWeight: '700'},
  onLight: {color: colors.ground},
  sub: {fontSize: type.small},
  error: {color: colors.accent, fontSize: type.body},
  note: {color: colors.dim, fontSize: type.body},
});
