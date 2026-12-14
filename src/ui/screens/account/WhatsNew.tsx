// What's new: the app's bundled changelog, newest first, each day above its
// changes, the newest in full color and older ones dimmer. Each entry takes
// the remote's focus, so the list scrolls to the next.
import React from 'react';
import {ScrollView, Text, View} from 'react-native';
import {changelog} from '../../../app/account';
import {colors, gutter, type, sheet} from '../../theme';
import {Block} from './parts';
import entries from '../../../../changelog-vega.json';

const shown = changelog(entries);

export function WhatsNew() {
  return (
    <View style={styles.page}>
      <Text style={styles.title}>What’s new</Text>
      <ScrollView>
        {shown.length ? (
          shown.map((entry, i) => (
            <Block key={entry.date} testID={`entry-${i}`}>
              <Text style={styles.date}>{entry.date}</Text>
              {entry.changes.map((change, j) => (
                <Text key={j} style={[styles.change, i > 0 && styles.older]}>
                  {`•  ${change}`}
                </Text>
              ))}
            </Block>
          ))
        ) : (
          <Block>
            <Text style={styles.date}>Nothing here yet.</Text>
          </Block>
        )}
      </ScrollView>
    </View>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, padding: gutter},
  title: {color: colors.text, fontSize: type.title, fontWeight: '700', marginBottom: 24},
  date: {color: colors.secondary, fontSize: type.small, marginBottom: 8},
  change: {color: colors.text, fontSize: type.body, marginBottom: 6},
  older: {color: colors.secondary},
});
