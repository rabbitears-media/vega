// Settings → Troubleshooting: this Fire TV's details, a way to send them
// to the server's admin, and, for an adult, what can be cleared, each
// confirmed first. Each detail takes the remote's focus, so the list scrolls
// to the next.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Platform, ScrollView, Text, View} from 'react-native';
import {
  CLEARS,
  clearBody,
  clearDetail,
  sendTroubleshooting,
  troubleshooting,
  type LocalClear,
  type TroubleshootingDetails,
} from '../../../app/account';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, type, sheet} from '../../theme';
import {Block, Choice, DialogCard, Heading, Row, Separator, detailColor, useBack} from './parts';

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
        serverVersion: model.serverVersion,
        readHealth: () => model.readHealth(),
        recent: model.reporter.recent,
        osVersion: osVersion(),
      }).then(setDetails),
    [model],
  );
  useEffect(() => {
    load().catch((e) => model.fail('troubleshooting', e));
  }, [load, model]);

  const memory = useMemo(() => model.memory, [model]);
  const kid = model.profile?.kind === 'kid';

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
        <DialogCard
          title={CLEARS[confirming].question}
          body={clearBody(confirming, details.pending)}>
          <Choice title="Cancel" preferred onPress={cancel} />
          <Choice
            title={CLEARS[confirming].button}
            danger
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
        </DialogCard>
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
      <ScrollView style={styles.list} contentContainerStyle={styles.content}>
        {details.rows.map((r) => (
          <Block key={r.label}>
            {(lit) => (
              <>
                <Text style={[styles.label, lit && styles.onLight]}>{r.label}</Text>
                <Text style={[styles.detail, {color: detailColor(lit)}]}>{r.value}</Text>
              </>
            )}
          </Block>
        ))}
        {details.errors.length ? <Heading text="Recent errors" /> : null}
        {details.errors.map((e, i) => (
          <Block key={i}>
            {(lit) => <Text style={[styles.detail, {color: detailColor(lit)}]}>{e}</Text>}
          </Block>
        ))}
        <Heading text="Actions" />
        <Row
          testID="send"
          title="Send to server log"
          detail={status}
          disabled={sending || !details.online}
          onPress={send}
        />
        {kid ? null : (
          <>
            <Separator testID="troubleshooting-separator" />
            {(Object.keys(CLEARS) as LocalClear[]).map((clear) => (
              <Row
                key={clear}
                testID={`clear-${clear}`}
                title={CLEARS[clear].title}
                detail={clearDetail(clear, details.online)}
                callout={CLEARS[clear].callout}
                danger
                disabled={clear === 'cache' && !details.online}
                onPress={() => setConfirming(clear)}
              />
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const osVersion = () => `${Platform.OS} ${Platform.Version}`;

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 60},
  title: {color: colors.text, fontSize: 48, fontWeight: '700'},
  list: {flex: 1, marginTop: 24},
  // A focused row lifts past its edges, which the list's clip would cut off.
  content: {paddingHorizontal: 32, paddingBottom: 60},
  label: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  onLight: {color: colors.ground},
  detail: {color: colors.secondary, fontSize: type.body},
});
