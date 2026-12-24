// Settings → Credits: the services the server credits, each with its notice and host, then
// the open-source packages this app ships, each opening to its version, license and text.
// Each block takes the remote's focus, so the list scrolls to the next.
import React, {useCallback, useEffect, useState} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {
  creditSources,
  licenseParagraphs,
  sourceHost,
  type CreditSource,
  type OpenSourcePackage,
} from '../../../app/credits';
import {useModel} from '../../model-context';
import {colors, gutter, type, sheet} from '../../theme';
import {Block, Heading, Row, detailColor, useBack} from './parts';
import packages from '../../../../generated/open-source.json';

export function Credits() {
  const model = useModel();
  const [sources, setSources] = useState<CreditSource[]>([]);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<OpenSourcePackage>();
  const close = useCallback(() => setOpen(undefined), []);
  useBack(open ? close : undefined);
  useEffect(() => {
    let live = true;
    creditSources(model.api)
      .then((s) => live && setSources(s))
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [model]);

  if (open)
    return (
      <View style={styles.page}>
        <Text style={styles.title}>{open.name}</Text>
        <Text style={styles.meta}>{`Version ${open.version} · ${open.license}`}</Text>
        <ScrollView style={styles.list} contentContainerStyle={styles.content}>
          <Row testID="credits-back" preferred title="Back" onPress={close} />
          {(licenseParagraphs(open.text).length
            ? licenseParagraphs(open.text)
            : ['This package ships no license text.']
          ).map((p, i) => (
            <Block key={i}>
              {(lit) => <Text style={[styles.text, lit && {color: colors.ground}]}>{p}</Text>}
            </Block>
          ))}
        </ScrollView>
      </View>
    );

  return (
    <View style={styles.page}>
      <Text style={styles.title}>Credits</Text>
      <ScrollView style={styles.list} contentContainerStyle={styles.content}>
        {sources.length ? <Heading text="Data and services" /> : null}
        {sources.map((s) => (
          <Block key={s.name} testID={`source-${s.name}`}>
            {(lit) => (
              <View style={styles.source}>
                <View style={styles.sourceText}>
                  <Text style={[styles.name, lit && {color: colors.ground}]}>{s.name}</Text>
                  <Text style={[styles.notice, {color: detailColor(lit)}]}>{s.notice}</Text>
                </View>
                <Text style={[styles.host, {color: detailColor(lit)}]}>{sourceHost(s.url)}</Text>
              </View>
            )}
          </Block>
        ))}
        {(packages as OpenSourcePackage[]).length ? <Heading text="Open-source software" /> : null}
        {(packages as OpenSourcePackage[]).map((p, i) => (
          <Row
            key={`${p.name}@${p.version}`}
            testID={`package-${p.name}`}
            preferred={i === 0 && !sources.length}
            title={p.name}
            value={p.license}
            onPress={() => setOpen(p)}
          />
        ))}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView>
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 60},
  title: {color: colors.text, fontSize: 48, fontWeight: '700'},
  meta: {color: colors.secondary, fontSize: type.body, marginTop: 12},
  list: {flex: 1, marginTop: 24},
  content: {paddingBottom: 60},
  source: {flexDirection: 'row', alignItems: 'center', gap: 32},
  sourceText: {flex: 1},
  name: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  notice: {fontSize: type.small},
  host: {fontSize: type.small},
  text: {color: colors.secondary, fontSize: type.small},
  error: {color: colors.accent, fontSize: type.body, marginTop: 16, marginLeft: 28},
});
