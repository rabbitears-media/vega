// What's new: the app's bundled changelog, newest first, each day above its
// changes, the newest in full color and older ones dimmer. Each entry takes
// the remote's focus, so the list scrolls to the next.
import React from 'react';
import {ScrollView, Text, View} from 'react-native';
import {changelog} from '../../../app/account';
import {colors, gutter, type, sheet} from '../../theme';
import {Block, detailColor} from './parts';
import entries from '../../../../changelog-vega.json';

const shown = changelog(entries);

export function WhatsNew() {
  return (
    <View style={styles.page}>
      <Text style={styles.title}>What’s new</Text>
      <ScrollView style={styles.list} contentContainerStyle={styles.content}>
        {shown.length ? (
          shown.map((entry, i) => (
            <Block key={entry.date} testID={`entry-${i}`}>
              {(lit) => (
                <>
                  <Text style={[styles.date, {color: detailColor(lit)}]}>{entry.date}</Text>
                  {entry.changes.map((change, j) => (
                    <Text
                      key={j}
                      style={[styles.change, i > 0 && styles.older, lit && {color: colors.ground}]}>
                      {`•  ${change}`}
                    </Text>
                  ))}
                </>
              )}
            </Block>
          ))
        ) : (
          <Block>
            {(lit) => (
              <Text style={[styles.date, {color: detailColor(lit)}]}>Nothing here yet.</Text>
            )}
          </Block>
        )}
      </ScrollView>
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 60},
  title: {color: colors.text, fontSize: 48, fontWeight: '700'},
  list: {flex: 1, marginTop: 24},
  content: {paddingBottom: 60},
  date: {color: colors.secondary, fontSize: type.small, marginBottom: 8},
  change: {color: colors.text, fontSize: type.body, marginBottom: 8},
  older: {color: colors.secondary},
});
