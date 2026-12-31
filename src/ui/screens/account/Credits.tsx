// Settings → Credits: the services the server credits, each with its notice and host, then
// the open-source packages this app ships, each opening to its version, license and text.
// Each block takes the remote's focus, so the list scrolls to the next.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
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

type Entry =
  | {key: string; kind: 'heading'; text: string}
  | {key: string; kind: 'source'; source: CreditSource}
  | {key: string; kind: 'package'; pkg: OpenSourcePackage; first: boolean}
  | {key: string; kind: 'error'; text: string};

const PACKAGES: Entry[] = (packages as OpenSourcePackage[]).length
  ? [
      {key: 'packages', kind: 'heading', text: 'Open-source software'},
      ...(packages as OpenSourcePackage[]).map(
        (pkg, i): Entry => ({
          key: `${pkg.name}@${pkg.version}`,
          kind: 'package',
          pkg,
          first: i === 0,
        }),
      ),
    ]
  : [];

export function Credits() {
  const model = useModel();
  const [sources, setSources] = useState<CreditSource[]>([]);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<OpenSourcePackage>();
  // Takes focus again on return from its license, the list kept mounted under it.
  const [last, setLast] = useState<OpenSourcePackage>();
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

  const entries = useMemo<Entry[]>(
    () => [
      ...(sources.length
        ? [{key: 'services', kind: 'heading', text: 'Data and services'} as Entry]
        : []),
      ...sources.map((source): Entry => ({key: source.name, kind: 'source', source})),
      ...PACKAGES,
      ...(error ? [{key: 'error', kind: 'error', text: error} as Entry] : []),
    ],
    [sources, error],
  );

  const paragraphs = open ? licenseParagraphs(open.text) : [];
  return (
    <>
      {open ? (
        <View style={styles.page}>
          <Text style={styles.title}>{open.name}</Text>
          <Text style={styles.meta}>{`Version ${open.version} · ${open.license}`}</Text>
          <ScrollView style={styles.list} contentContainerStyle={styles.content}>
            <Row testID="credits-back" preferred title="Back" onPress={close} />
            {(paragraphs.length ? paragraphs : ['This package ships no license text.']).map(
              (p, i) => (
                <Block key={i}>
                  {(lit) => <Text style={[styles.text, lit && {color: colors.ground}]}>{p}</Text>}
                </Block>
              ),
            )}
          </ScrollView>
        </View>
      ) : null}
      <View style={[styles.page, open && styles.gone]}>
        <Text style={styles.title}>Credits</Text>
        <FlatList
          style={styles.list}
          contentContainerStyle={styles.content}
          data={entries}
          keyExtractor={(e) => e.key}
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews
          windowSize={5}
          renderItem={({item}) => {
            switch (item.kind) {
              case 'heading':
                return <Heading text={item.text} />;
              case 'source':
                return (
                  <Block testID={`source-${item.source.name}`}>
                    {(lit) => (
                      <View style={styles.source}>
                        <View style={styles.sourceText}>
                          <Text style={[styles.name, lit && {color: colors.ground}]}>
                            {item.source.name}
                          </Text>
                          <Text style={[styles.notice, {color: detailColor(lit)}]}>
                            {item.source.notice}
                          </Text>
                        </View>
                        <Text style={[styles.host, {color: detailColor(lit)}]}>
                          {sourceHost(item.source.url)}
                        </Text>
                      </View>
                    )}
                  </Block>
                );
              case 'package':
                return (
                  <Row
                    testID={`package-${item.pkg.name}`}
                    preferred={last ? !open && item.pkg === last : item.first && !sources.length}
                    title={item.pkg.name}
                    value={item.pkg.license}
                    onPress={() => {
                      setLast(item.pkg);
                      setOpen(item.pkg);
                    }}
                  />
                );
              case 'error':
                return <Text style={styles.error}>{item.text}</Text>;
            }
          }}
        />
      </View>
    </>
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
  gone: {display: 'none'},
});
