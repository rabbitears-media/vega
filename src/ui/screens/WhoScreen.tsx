// Who's watching: the household's profiles, a PIN pad for one that has a PIN.
import {ApiError} from '@rabbit-ears/core';
import {tint} from '@rabbit-ears/core/uid';
import React, {useState} from 'react';
import {Text, View} from 'react-native';
import type {Profile} from '../../app/model';
import {Button, Focusable, FocusRow} from '../focus';
import {useModel} from '../model-context';
import {colors, gutter, profileColors, type, sheet} from '../theme';
import {useReady} from '../ready';

export function WhoScreen() {
  const model = useModel();
  const [pinFor, setPinFor] = useState<Profile>();
  const [error, setError] = useState<string>();
  useReady(!pinFor && model.profiles.length > 0 && 'who');
  const choose = async (profile: Profile, pin?: string) => {
    setError(undefined);
    try {
      await model.choose(profile, pin);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'pin_required') return setPinFor(profile);
      setError(e instanceof ApiError && e.status === 403 ? 'That PIN isn’t right.' : String(e));
    }
  };
  if (pinFor)
    return (
      <View style={styles.page}>
        <Text style={styles.title}>{`Enter ${pinFor.name}’s PIN`}</Text>
        <PinPad onDone={(pin) => choose(pinFor, pin)} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Button title="Back" onPress={() => setPinFor(undefined)} />
      </View>
    );
  const household = model.me?.household?.name;
  return (
    <View style={styles.page}>
      <Text style={styles.title}>Who’s watching?</Text>
      <FocusRow style={styles.faces}>
        {model.profiles.map((p, i) => (
          <Focusable
            key={p.id}
            testID={`profile-${p.name}`}
            label={p.name}
            hint={`Watch as ${p.name}`}
            preferred={i === 0}
            onPress={() => (p.hasPin ? setPinFor(p) : choose(p))}
            style={styles.face}>
            {(focused) => (
              <>
                <View
                  style={[
                    styles.circle,
                    {backgroundColor: p.color ?? profileColors[tint(p.id, profileColors.length)]},
                    focused && styles.circleFocused,
                  ]}>
                  <Text style={styles.initial}>{p.name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <Text style={[styles.name, focused && styles.nameFocused]}>{p.name}</Text>
              </>
            )}
          </Focusable>
        ))}
      </FocusRow>
      {household ? (
        <Text style={styles.household}>{`This Fire TV is in ${household}.`}</Text>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.footer}>
        <Button title="Sign out" onPress={() => model.signOut()} />
      </View>
    </View>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];

/** Four digits, sent on the fourth. */
function PinPad({onDone}: {onDone: (pin: string) => void}) {
  const [pin, setPin] = useState('');
  const press = (k: string) => {
    if (k === '⌫') return setPin((p) => p.slice(0, -1));
    const next = (pin + k).slice(0, 4);
    setPin(next.length === 4 ? '' : next);
    if (next.length === 4) onDone(next);
  };
  return (
    <View>
      <Text style={styles.dots}>{'●'.repeat(pin.length) + '○'.repeat(4 - pin.length)}</Text>
      <View style={styles.pad}>
        {KEYS.map((k, i) =>
          k ? (
            <Focusable
              key={k}
              label={k === '⌫' ? 'Delete' : k}
              preferred={k === '1'}
              onPress={() => press(k)}
              style={styles.key}
              focusedStyle={styles.keyFocused}>
              {() => <Text style={styles.keyText}>{k}</Text>}
            </Focusable>
          ) : (
            <View key={`gap-${i}`} style={styles.gap} />
          ),
        )}
      </View>
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, alignItems: 'center', paddingTop: 140},
  title: {color: colors.text, fontSize: type.title, fontWeight: '700'},
  faces: {flexDirection: 'row', marginTop: 80, paddingHorizontal: gutter},
  face: {alignItems: 'center', marginHorizontal: 28},
  circle: {
    width: 200,
    height: 200,
    borderRadius: 100,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.8,
  },
  circleFocused: {opacity: 1, borderWidth: 6, borderColor: colors.focus},
  initial: {color: colors.text, fontSize: 96, fontWeight: '700'},
  name: {color: colors.secondary, fontSize: type.body, marginTop: 20},
  nameFocused: {color: colors.text},
  household: {color: colors.secondary, fontSize: type.small, marginTop: 60},
  error: {color: colors.error, fontSize: type.body, marginTop: 24},
  footer: {position: 'absolute', bottom: 60, right: gutter},
  dots: {color: colors.text, fontSize: 56, letterSpacing: 16, textAlign: 'center', marginTop: 40},
  pad: {flexDirection: 'row', flexWrap: 'wrap', width: 3 * 132, marginTop: 30, marginBottom: 30},
  key: {
    width: 112,
    height: 96,
    margin: 10,
    borderRadius: 12,
    backgroundColor: colors.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyFocused: {backgroundColor: colors.focus},
  keyText: {color: colors.text, fontSize: type.heading},
  gap: {width: 112, height: 96, margin: 10},
});
