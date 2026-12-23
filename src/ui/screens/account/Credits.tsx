// Settings → Credits: the services the server credits, each with its notice and host, then
// the open-source packages this app ships, each opening to its version, license and text.
// Each block takes the remote's focus, so the list scrolls to the next.
import React, {useCallback, useEffect, useState} from 'react';
import {Text, View} from 'react-native';
import {
  creditSources,
  licenseParagraphs,
  sourceHost,
  type CreditSource,
  type OpenSourcePackage,
} from '../../../app/credits';
import {useModel} from '../../model-context';
import {Icon} from '../../icon';
import {colors, type, sheet} from '../../theme';
import {Block, Group, Heading, Row, SettingsPage, detailColor, useBack} from './parts';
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

  const aside = <Icon name="scroll-text" size={200} color={colors.secondary} />;
  const all = packages as OpenSourcePackage[];

  if (open)
    return (
      <SettingsPage
        title={open.name}
        detail={`Version ${open.version} · ${open.license}`}
        aside={aside}>
        <Row testID="credits-back" preferred last title="Back" onPress={close} />
        <View style={styles.licenseGap} />
        <Group>
          {(licenseParagraphs(open.text).length
            ? licenseParagraphs(open.text)
            : ['This package ships no license text.']
          ).map((p, i, paras) => (
            <Block key={i} last={i === paras.length - 1}>
              {(lit) => <Text style={[styles.text, lit && {color: colors.ground}]}>{p}</Text>}
            </Block>
          ))}
        </Group>
      </SettingsPage>
    );

  return (
    <SettingsPage title="Credits" aside={aside}>
      {sources.length ? <Heading text="Data and services" /> : null}
      {sources.length ? (
        <Group testID="credits-sources">
          {sources.map((s, i) => (
            <Block key={s.name} testID={`source-${s.name}`} last={i === sources.length - 1}>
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
        </Group>
      ) : null}
      {all.length ? <Heading text="Open-source software" /> : null}
      {all.length ? (
        <Group testID="credits-packages">
          {all.map((p, i) => (
            <Row
              key={`${p.name}@${p.version}`}
              testID={`package-${p.name}`}
              preferred={i === 0 && !sources.length}
              last={i === all.length - 1}
              title={p.name}
              value={p.license}
              onPress={() => setOpen(p)}
            />
          ))}
        </Group>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </SettingsPage>
  );
}

const styles = sheet({
  licenseGap: {height: 34},
  source: {flexDirection: 'row', alignItems: 'center', gap: 32},
  sourceText: {flex: 1},
  name: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  notice: {fontSize: type.small},
  host: {fontSize: type.small},
  text: {color: colors.secondary, fontSize: type.small},
  error: {color: colors.accent, fontSize: type.body, marginTop: 16, marginLeft: 28},
});
