// Preferences → Troubleshooting: this Fire TV's details, a way to send them
// to the server's admin, and what can be cleared, each confirmed first. Each
// detail takes the remote's focus, so the list scrolls to the next.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Platform, ScrollView, Text, View} from 'react-native';
import {
  CLEARS,
  ProfileMemory,
  clearBody,
  clearDetail,
  sendTroubleshooting,
  troubleshooting,
  type LocalClear,
  type TroubleshootingDetails,
} from '../../../app/account';
import {Button, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, type, sheet} from '../../theme';
import {Block, Row, useBack} from './parts';

export function Troubleshooting() {
  const model = useModel();
  const nav = useNav();
  const [details, setDetails] = useState<TroubleshootingDetails>();
  const [status, setStatus] = useState<string>();
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState<LocalClear>();
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => setConfirming(undefined), []);
  useBack(confirming ? cancel : undefined);

  const load = useCallback(
    () =>
      troubleshooting({
        api: model.api,
        session: model.session,
        profile: model.profile,
        me: model.me,
        base: model.base,
        recent: model.reporter.recent,
        osVersion: osVersion(),
      }).then(setDetails),
    [model],
  );
  useEffect(() => {
    load().catch((e) => model.fail('troubleshooting', e));
  }, [load, model]);

  const memory = useMemo(() => new ProfileMemory(model.storage), [model]);

  if (!details)
    return (
      <View style={styles.page}>
        <Text style={styles.title}>Troubleshooting</Text>
        <Text style={styles.detail}>Loading…</Text>
      </View>
    );

  if (confirming)
    return (
      <View style={styles.page}>
        <Text style={styles.title}>{CLEARS[confirming].question}</Text>
        <Text style={styles.body}>{clearBody(confirming, details.pending)}</Text>
        <FocusRow style={styles.buttons}>
          <Button title="Cancel" preferred onPress={cancel} />
          <Button
            title={CLEARS[confirming].button}
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              // What is unsent is dropped, never waited on.
              model.session?.queue.stop();
              try {
                if (confirming === 'reset') {
                  memory.forget();
                  await model.signOut();
                } else {
                  await model.clearLocalData();
                  nav.pop();
                }
              } catch (e) {
                model.fail('troubleshooting.clear', e, 'Couldn’t clear this Fire TV.');
                setBusy(false);
                setConfirming(undefined);
              }
            }}
          />
        </FocusRow>
      </View>
    );

  const send = async () => {
    setSending(true);
    try {
      await sendTroubleshooting(model.api, details, model.reporter.version, osVersion());
      setStatus('Sent to your server');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
    setSending(false);
  };

  return (
    <View style={styles.page}>
      <Text style={styles.title}>Troubleshooting</Text>
      <ScrollView>
        {details.rows.map((r) => (
          <Block key={r.label}>
            <Text style={styles.label}>{r.label}</Text>
            <Text style={styles.detail}>{r.value}</Text>
          </Block>
        ))}
        {details.errors.length ? <Text style={styles.heading}>Recent errors</Text> : null}
        {details.errors.map((e, i) => (
          <Block key={i}>
            <Text style={styles.detail}>{e}</Text>
          </Block>
        ))}
        <View style={styles.actions}>
          <Row
            testID="send"
            title="Send to server log"
            detail={status}
            disabled={sending || !details.online}
            onPress={send}
          />
          {(Object.keys(CLEARS) as LocalClear[]).map((clear) => (
            <View key={clear}>
              <Row
                testID={`clear-${clear}`}
                title={CLEARS[clear].title}
                danger
                disabled={clear === 'cache' && !details.online}
                onPress={() => setConfirming(clear)}
              />
              {CLEARS[clear].callout ? (
                <Text style={styles.callout}>{CLEARS[clear].callout}</Text>
              ) : null}
              <Text style={styles.note}>{clearDetail(clear, details.online)}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const osVersion = () => `${Platform.OS} ${Platform.Version}`;

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, padding: gutter},
  title: {color: colors.text, fontSize: type.title, fontWeight: '700', marginBottom: 24},
  body: {color: colors.secondary, fontSize: type.body, marginTop: 8, width: 1200},
  buttons: {flexDirection: 'row', marginTop: 48},
  label: {color: colors.secondary, fontSize: type.small},
  detail: {color: colors.text, fontSize: type.body},
  heading: {color: colors.secondary, fontSize: type.body, marginTop: 24, marginLeft: 24},
  actions: {marginTop: 24},
  callout: {color: colors.accent, fontSize: type.small, fontWeight: '600', marginLeft: 8},
  note: {color: colors.secondary, fontSize: type.small, marginLeft: 8, marginBottom: 24},
});
