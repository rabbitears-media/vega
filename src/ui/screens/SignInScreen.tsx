// Linking with a code an adult approves elsewhere, as every TV client signs
// in; a password is the way out where no other device is at hand.
import React, {useCallback, useEffect, useState} from 'react';
import {Image, Text, View} from 'react-native';
import {codeParts, linkAddress, linkStatus, runLink, type LinkState} from '../../app/link';
import type {Found} from '../../app/server';
import {Button, Field, FocusRow} from '../focus';
import {useModel} from '../model-context';
import {colors, gutter, type, sheet} from '../theme';
import {Brand, FieldLabel, Page, pageStyles} from './Page';
import {useReady} from '../ready';
import {useBack} from './account/parts';

export function SignInScreen({found}: {found: Found}) {
  const model = useModel();
  const [password, setPassword] = useState(false);
  useBack(useCallback(() => model.signOut(), [model]));
  return password ? (
    <PasswordView found={found} back={() => setPassword(false)} />
  ) : (
    <LinkView found={found} password={() => setPassword(true)} />
  );
}

function LinkView({found, password}: {found: Found; password: () => void}) {
  const model = useModel();
  const [state, setState] = useState<LinkState>({kind: 'starting'});
  const [attempt, setAttempt] = useState(0);
  useEffect(
    () =>
      runLink({
        api: model.anonymous(found),
        base: found.base,
        deviceName: 'Fire TV',
        mismatch: (refusal) => model.mismatch(found.base, refusal),
        onState: (s) => {
          setState(s);
          if (s.kind === 'approved')
            model.signedIn(found, s.signIn).catch((e) => model.fail('sign-in.link', e, String(e)));
        },
      }),
    [model, found, attempt],
  );
  useReady(state.kind === 'waiting' && `link ${state.link.code}`);
  const address = linkAddress(found.base, found.health.publicUrl);
  const steps = [
    ['Scan the code, or open ', address],
    ['Sign in as an adult in your household', ''],
    ['Enter this code', ''],
  ];
  const code = state.kind === 'waiting' ? codeParts(state.link.code) : undefined;
  return (
    <View style={styles.page}>
      <Brand name={found.health.serverName} plain={!found.encrypted} />
      <View style={styles.columns}>
        <View style={styles.steps}>
          <Text style={styles.title}>Link this Fire TV</Text>
          {steps.map(([text, bold], i) => (
            <View key={i} style={styles.step}>
              <View style={styles.number}>
                <Text style={styles.numberText}>{i + 1}</Text>
              </View>
              <Text style={styles.stepText}>
                {text}
                {bold ? <Text style={styles.stepBold}>{bold}</Text> : null}
              </Text>
            </View>
          ))}
          <View style={styles.codeRow} aria-label={code && `Code ${code.join('')}`}>
            {code && !code[1] ? (
              <Text testID="link-code" style={styles.code}>
                {code[0]}
              </Text>
            ) : null}
            {code?.[1] ? (
              <>
                <Text testID="link-code" style={styles.code}>
                  {code[0]}
                </Text>
                <View style={styles.dash} />
                <Text style={styles.code}>{code[1]}</Text>
              </>
            ) : null}
          </View>
        </View>
        <View style={[styles.qrBox, state.kind !== 'waiting' && styles.qrWaiting]}>
          {state.kind === 'waiting' ? (
            <Image source={{uri: state.qr}} style={styles.qr} aria-label="Code to scan" />
          ) : null}
        </View>
      </View>
      <View style={styles.footer}>
        <Status state={state} />
        <FocusRow style={styles.buttons}>
          <Button title="Get a new code" onPress={() => setAttempt((n) => n + 1)} />
          <Button title="Sign in with a password instead" preferred onPress={password} />
          <Button title="Choose another server" onPress={() => model.signOut()} />
        </FocusRow>
      </View>
    </View>
  );
}

/** What the screen says of the code; alone redrawn each second of its countdown. */
function Status({state}: {state: LinkState}) {
  const expires = state.kind === 'waiting' ? new Date(state.link.expiresAt).getTime() : undefined;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (expires === undefined) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expires]);
  return (
    <Text style={styles.status}>
      {linkStatus(state, expires === undefined ? undefined : (expires - now) / 1000)}
    </Text>
  );
}

function PasswordView({found, back}: {found: Found; back: () => void}) {
  const model = useModel();
  const [email, setEmail] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const name = found.health.serverName || 'Rabbit Ears';
  const signIn = async () => {
    if (busy || !email || !secret) return;
    setBusy(true);
    setError(undefined);
    try {
      await model.signInWithPassword(found, email.trim(), secret);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Page title={`Sign in to ${name}`} name={name} plain={!found.encrypted} error={error}>
      <View style={styles.server}>
        <Text style={styles.serverLabel}>Server</Text>
        <Text style={styles.serverValue}>{found.base.replace(/^https?:\/\//, '')}</Text>
      </View>
      <FieldLabel text="Email" />
      <Field
        style={pageStyles.input}
        value={email}
        aria-label="Email"
        accessibilityHint="Your email address"
        onChangeText={setEmail}
        placeholder="Email"
        autoCapitalize="none"
        keyboardType="email-address"
        hasTVPreferredFocus
      />
      <FieldLabel text="Password" />
      <Field
        style={pageStyles.input}
        value={secret}
        aria-label="Password"
        accessibilityHint="Your password"
        onChangeText={setSecret}
        onSubmitEditing={signIn}
        placeholder="Password"
        secureTextEntry
      />
      {/* One per row: Down from the password reaches Sign in, not the button nearer its middle. */}
      <FocusRow style={pageStyles.row}>
        <Button
          title={busy ? 'Signing in…' : 'Sign in'}
          primary
          onPress={signIn}
          disabled={busy || !email || !secret}
        />
      </FocusRow>
      <FocusRow style={styles.next}>
        <Button title="Link with a code instead" onPress={back} />
      </FocusRow>
    </Page>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 60},
  columns: {flexDirection: 'row', justifyContent: 'space-between'},
  steps: {flex: 1, gap: 32},
  title: {color: colors.text, fontSize: 80, fontWeight: '700'},
  step: {flexDirection: 'row', alignItems: 'center', gap: 24},
  number: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.tonal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: {color: colors.text, fontSize: type.body, fontWeight: '700'},
  stepText: {color: colors.secondary, fontSize: type.body, flex: 1},
  stepBold: {color: colors.text, fontWeight: '700'},
  codeRow: {flexDirection: 'row', alignItems: 'center', gap: 18, marginLeft: 76, minHeight: 150},
  code: {color: colors.text, fontSize: 128, fontWeight: '700', letterSpacing: 12},
  dash: {width: 42, height: 14, borderRadius: 7, backgroundColor: colors.accent},
  qrBox: {width: 440, height: 440, padding: 26, borderRadius: 24, backgroundColor: '#fff'},
  qrWaiting: {opacity: 0.2},
  qr: {width: 388, height: 388},
  footer: {marginTop: 40},
  status: {color: colors.secondary, fontSize: type.body},
  buttons: {flexDirection: 'row', marginTop: 32},
  next: {flexDirection: 'row', marginTop: 24},
  server: {flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 24},
  serverLabel: {color: colors.dim, fontSize: type.body},
  serverValue: {color: colors.text, fontSize: type.body, fontWeight: '700'},
});
