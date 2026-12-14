// After a password sign-in of an adult in several households: which one this
// Fire TV shows. Focus starts on their own; picking a row continues.
import type {Schemas} from '@rabbit-ears/core';
import React, {useState} from 'react';
import {Text, View} from 'react-native';
import {Focusable} from '../../focus';
import {colors, gutter, type, sheet} from '../../theme';

export function HouseholdChoiceScreen(p: {
  /** The adult's households, their own first. */
  households: Schemas['HouseholdChoice'][];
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
      <Text style={styles.title}>Which household is this Fire TV in?</Text>
      <View style={styles.list}>
        {p.households.map((h, i) => (
          <Focusable
            key={h.id}
            testID={`household-${h.id}`}
            label={`${h.name}’s household, ${i === 0 ? 'yours' : 'visiting'}`}
            hint="Puts this Fire TV in it"
            preferred={i === 0}
            disabled={busy}
            onPress={() => pick(h)}
            style={styles.row}
            focusedStyle={styles.rowFocused}>
            {(focused) => (
              <View>
                <Text
                  style={[
                    styles.name,
                    focused && styles.nameFocused,
                  ]}>{`${h.name}’s household`}</Text>
                <Text style={[styles.sub, focused && styles.nameFocused]}>
                  {i === 0 ? 'Yours' : 'Visiting'}
                </Text>
              </View>
            )}
          </Focusable>
        ))}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
      <Text style={styles.sub}>Your choice will be remembered on this Fire TV.</Text>
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter + 24, paddingTop: 120},
  title: {color: colors.text, fontSize: type.title, fontWeight: '700'},
  list: {marginVertical: 44, width: 1000},
  row: {backgroundColor: colors.raised, borderRadius: 20, padding: 34, marginBottom: 24},
  rowFocused: {backgroundColor: colors.focus},
  name: {color: colors.text, fontSize: type.heading, fontWeight: '700'},
  nameFocused: {color: colors.ground},
  sub: {color: colors.secondary, fontSize: type.body, marginTop: 4},
  error: {color: colors.error, fontSize: type.body},
});
