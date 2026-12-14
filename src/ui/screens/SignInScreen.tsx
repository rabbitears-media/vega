// Linking with a code an adult approves elsewhere, as every TV client signs
// in; a password is the way out where no other device is at hand.
import React, {useEffect, useState} from 'react';
import {Image, Text, View} from 'react-native';
import {linkAddress, runLink, type LinkState} from '../../app/link';
import type {Found} from '../../app/server';
import {Button, Field, FocusRow} from '../focus';
import {useModel} from '../model-context';
import {colors, sheet} from '../theme';
import {Page, pageStyles} from './Page';
import {useReady} from '../ready';

export function SignInScreen({found}: {found: Found}) {
  const [password, setPassword] = useState(false);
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
        onState: (s) => {
          setState(s);
          if (s.kind === 'approved')
            model.signedIn(found, s.signIn).catch((e) => model.fail('sign-in.link', e, String(e)));
        },
      }),
    [model, found, attempt],
  );
  useReady(state.kind === 'waiting' && `link ${state.link.code}`);
  const status =
    state.kind === 'expired'
      ? 'This code has expired.'
      : state.kind === 'denied'
      ? 'This code was declined.'
      : state.kind === 'failed'
      ? state.message
      : state.kind === 'waiting'
      ? `The code works until ${new Date(state.link.expiresAt).toLocaleTimeString()}.`
      : 'Getting a code…';
  return (
    <Page title="Link this Fire TV">
      <View style={styles.columns}>
        <View>
          <Text style={pageStyles.body}>
            {`1 Scan the code, or open ${linkAddress(found.base, found.health.publicUrl)}`}
          </Text>
          <Text style={pageStyles.body}>2 Sign in as an adult in your household</Text>
          <Text style={pageStyles.body}>3 Enter this code</Text>
          <Text testID="link-code" style={styles.code}>
            {state.kind === 'waiting' ? state.link.code : '—'}
          </Text>
        </View>
        {state.kind === 'waiting' ? (
          <Image source={{uri: state.qr}} style={styles.qr} aria-label="Code to scan" />
        ) : null}
      </View>
      <Text style={pageStyles.body}>{status}</Text>
      <FocusRow style={pageStyles.row}>
        <Button title="Get a new code" onPress={() => setAttempt((n) => n + 1)} />
        <Button title="Sign in with a password instead" preferred onPress={password} />
        <Button title="Choose another server" onPress={() => model.signOut()} />
      </FocusRow>
    </Page>
  );
}

function PasswordView({found, back}: {found: Found; back: () => void}) {
  const model = useModel();
  const [email, setEmail] = useState('');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const signIn = async () => {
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
    <Page title="Sign in" error={error}>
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
        <Button title="Sign in" onPress={signIn} disabled={busy || !email || !secret} />
      </FocusRow>
      <FocusRow style={styles.next}>
        <Button title="Link with a code instead" onPress={back} />
      </FocusRow>
    </Page>
  );
}

const styles = sheet({
  columns: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 24},
  next: {flexDirection: 'row', marginTop: 24},
  code: {color: colors.text, fontSize: 96, fontWeight: '700', letterSpacing: 8, marginTop: 24},
  qr: {width: 360, height: 360, backgroundColor: '#fff', marginRight: 40},
});
