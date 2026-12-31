import React, {useCallback, useState} from 'react';
import {Text} from 'react-native';
import {mismatchDetail, mismatchTitle} from '../../app/mismatch';
import {findServer} from '../../app/server';
import {Button, Field, FocusRow} from '../focus';
import {useModel} from '../model-context';
import {Page, pageStyles} from './Page';
import {useReady} from '../ready';
import {useBack} from './account/parts';

export function ServerScreen() {
  const model = useModel();
  const [address, setAddress] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string>();
  useReady('server');
  const check = async () => {
    if (checking || !address.trim()) return;
    setChecking(true);
    setError(undefined);
    try {
      model.chose(await findServer(address, model.send));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  };
  return (
    <Page title="Choose your server" large error={error}>
      <Text style={pageStyles.body}>
        This Fire TV can’t search the network. Enter your server’s address.
      </Text>
      <Field
        testID="server-address"
        aria-label="Server address"
        accessibilityHint="Your Rabbit Ears server’s address"
        style={pageStyles.input}
        value={address}
        onChangeText={setAddress}
        onSubmitEditing={check}
        placeholder="media.example.com"
        autoCapitalize="none"
        autoCorrect={false}
        hasTVPreferredFocus
      />
      <FocusRow style={pageStyles.row}>
        <Button
          title={checking ? `Checking ${address}…` : 'Check address'}
          onPress={check}
          disabled={checking || !address.trim()}
        />
      </FocusRow>
    </Page>
  );
}

export function UnencryptedScreen() {
  const model = useModel();
  const phase = model.phase;
  useReady(phase.kind === 'unencrypted' && 'unencrypted');
  useBack(useCallback(() => model.signOut(), [model]));
  if (phase.kind !== 'unencrypted') return null;
  return (
    <Page title="This connection isn’t encrypted" name={phase.found.health.serverName} plain large>
      <Text style={pageStyles.body}>
        {`${phase.found.base} answers only without encryption. Anyone on this network could read what this TV sends, your password among it.`}
      </Text>
      <FocusRow style={pageStyles.row}>
        <Button title="Use it anyway" onPress={() => model.accept(phase.found)} />
        <Button title="Choose another server" preferred onPress={() => model.signOut()} />
      </FocusRow>
    </Page>
  );
}

/** The server answered the launch with what this build can't use: which side to update. */
export function MismatchScreen() {
  const model = useModel();
  const phase = model.phase;
  useReady(phase.kind === 'mismatched' && 'mismatched');
  if (phase.kind !== 'mismatched') return null;
  return (
    <Page title={mismatchTitle(phase.mismatch)} plain={model.plain} large>
      <Text style={pageStyles.body}>{mismatchDetail(phase.mismatch)}</Text>
      <FocusRow style={pageStyles.row}>
        <Button title="Try again" preferred onPress={() => model.retry()} />
        <Button title="Sign out" onPress={() => model.signOut()} />
      </FocusRow>
    </Page>
  );
}
