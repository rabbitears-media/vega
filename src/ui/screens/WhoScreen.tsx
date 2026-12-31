// Who's watching: the household's profiles, a PIN pad for one that has a PIN.
import {ApiError, ok} from '@rabbit-ears/core';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Text, View} from 'react-native';
import type {Profile} from '../../app/model';
import {Button, Focusable, FocusRow} from '../focus';
import {Icon} from '../icon';
import {useModel} from '../model-context';
import {householdLabel, possessive} from '../possessive';
import {colors, type, sheet} from '../theme';
import {useReady} from '../ready';
import {Brand} from './Page';
import {Face, useBack} from './account/parts';

/** The server's name, read once; absent until it answers, and when the server has none. */
function useServerName(): string | undefined {
  const model = useModel();
  const [name, setName] = useState<string>();
  useEffect(() => {
    let live = true;
    // A model not yet signed in has no client to ask.
    Promise.resolve()
      .then(() => ok(model.api.GET('/health')))
      .then((h) => live && setName(h.serverName))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [model]);
  return name;
}

const LOCKED = 'Too many tries. Try again in 15 minutes.';

export function WhoScreen() {
  const model = useModel();
  const serverName = useServerName();
  const [pinFor, setPinFor] = useState(() =>
    model.phase.kind === 'who' ? model.phase.pin : undefined,
  );
  const [error, setError] = useState<string>();
  // Counts the pad's closings: a PIN answer that lands after one is dropped.
  const closings = useRef(0);
  useReady(!pinFor && model.profiles.length > 0 && 'who');
  const closePad = useCallback(() => {
    closings.current++;
    setPinFor(undefined);
    setError(undefined);
  }, []);
  useBack(pinFor ? closePad : undefined);
  const choose = async (profile: Profile, pin?: string) => {
    const pad = closings.current;
    setError(undefined);
    try {
      await model.choose(profile, pin);
    } catch (e) {
      if (closings.current !== pad) return;
      if (e instanceof ApiError && e.code === 'pin_required') return setPinFor(profile);
      setError(
        e instanceof ApiError && e.code === 'pin_locked'
          ? LOCKED
          : e instanceof ApiError && e.status === 403
          ? 'That PIN isn’t right.'
          : String(e),
      );
    }
  };
  if (pinFor)
    return (
      <View style={styles.scrim}>
        <View style={styles.card}>
          <Face id={pinFor.id} name={pinFor.name} color={pinFor.color} size={120} />
          <Text style={styles.pinTitle}>{`Enter ${possessive(pinFor.name)} PIN`}</Text>
          <PinPad onDone={(pin) => choose(pinFor, pin)} locked={error === LOCKED} />
          <Text style={[styles.hint, error ? {color: colors.accent} : null]}>
            {error ?? 'Forgot it? An adult in your household can reset it.'}
          </Text>
          <Button title="Back" preferred={error === LOCKED} onPress={closePad} />
        </View>
      </View>
    );
  const me = model.me;
  return (
    <View style={styles.page}>
      <View style={styles.brand}>
        <Brand name={serverName} plain={model.plain} />
      </View>
      <View style={styles.center}>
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
              style={styles.face}
              focusedStyle={styles.faceFocused}>
              {(focused) => (
                <>
                  <Face
                    id={p.id}
                    name={p.name}
                    color={p.color}
                    size={200}
                    locked={p.hasPin}
                    style={focused ? styles.cast : undefined}
                  />
                  <Text style={styles.name} numberOfLines={1}>
                    {p.name}
                  </Text>
                </>
              )}
            </Focusable>
          ))}
        </FocusRow>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <View style={styles.household}>
          <Text style={styles.householdText}>
            {`This Fire TV is in ${
              me?.account ? householdLabel(me.household, me.account.name) : 'your household'
            }.`}
          </Text>
          <Button title="Sign in as someone else" onPress={() => model.signOut()} />
        </View>
      </View>
    </View>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '⌫'];

/** Four digits, sent on the fourth and held until onDone settles; `locked` turns the keys off. */
function PinPad({onDone, locked}: {onDone: (pin: string) => Promise<unknown>; locked: boolean}) {
  const [pin, setPin] = useState('');
  const press = async (k: string) => {
    if (pin.length === 4) return;
    if (k === '⌫') return setPin((p) => p.slice(0, -1));
    const next = pin + k;
    setPin(next);
    if (next.length < 4) return;
    await onDone(next);
    setPin('');
  };
  return (
    <>
      <View style={styles.dots} aria-label={`${pin.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={[styles.dot, i < pin.length && styles.dotFilled]} />
        ))}
      </View>
      <View style={styles.keys}>
        {KEYS.map((k) => (
          <Focusable
            key={k}
            label={k === '⌫' ? 'Delete' : k}
            preferred={k === '1'}
            disabled={locked}
            onPress={() => press(k)}
            style={styles.key}
            focusedStyle={styles.keyFocused}>
            {(focused) =>
              k === '⌫' ? (
                <Icon name="delete" size={40} color={focused ? colors.ground : colors.text} />
              ) : (
                <Text style={[styles.keyText, focused && {color: colors.ground}]}>{k}</Text>
              )
            }
          </Focusable>
        ))}
      </View>
    </>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  brand: {position: 'absolute', top: 60, left: 80},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 56},
  title: {color: colors.text, fontSize: 80, fontWeight: '700'},
  faces: {flexDirection: 'row', gap: 88, paddingVertical: 24},
  face: {alignItems: 'center', gap: 40, padding: 8},
  faceFocused: {transform: [{scale: 1.14}]},
  cast: {
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 30,
    shadowOffset: {width: 0, height: 16},
    elevation: 24,
  },
  name: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  error: {color: colors.accent, fontSize: type.body},
  household: {flexDirection: 'row', alignItems: 'center', gap: 28},
  householdText: {color: colors.secondary, fontSize: type.body},
  scrim: {
    flex: 1,
    backgroundColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    backgroundColor: colors.raised,
    borderRadius: 36,
    paddingVertical: 52,
    paddingHorizontal: 80,
    alignItems: 'center',
    gap: 34,
  },
  pinTitle: {color: colors.text, fontSize: 48, fontWeight: '700'},
  dots: {flexDirection: 'row', gap: 28},
  dot: {width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(242,242,247,0.25)'},
  dotFilled: {backgroundColor: colors.accent},
  keys: {flexDirection: 'row', gap: 14},
  key: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: colors.tonal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyFocused: {backgroundColor: colors.focus, transform: [{scale: 1.08}]},
  keyText: {color: colors.text, fontSize: 40, fontWeight: '600'},
  hint: {color: colors.secondary, fontSize: 26},
});
