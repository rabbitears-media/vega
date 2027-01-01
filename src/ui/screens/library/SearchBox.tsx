// The pill a search types into: a glass before the field, whose on-screen keyboard Select opens.
import React from 'react';
import {View} from 'react-native';
import {Field} from '../../focus';
import {Icon} from '../../icon';
import {colors, sheet} from '../../theme';

export function SearchBox(p: {
  testID: string;
  value: string;
  label: string;
  placeholder: string;
  /** Takes no typing. */
  disabled?: boolean;
  onChangeText: (text: string) => void;
}) {
  return (
    <View style={styles.search}>
      <View style={styles.glass} pointerEvents="none">
        <Icon name="search" size={48} color={colors.secondary} />
      </View>
      <Field
        testID={p.testID}
        style={styles.field}
        value={p.value}
        aria-label={p.label}
        accessibilityHint={p.placeholder}
        placeholder={p.placeholder}
        editable={!p.disabled}
        onChangeText={p.onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}

const styles = sheet({
  search: {alignSelf: 'center', width: 1000, minHeight: 112, justifyContent: 'center'},
  glass: {position: 'absolute', left: 32, top: 32, zIndex: 1},
  // Vega's text input draws its text at the top and grows with it, so a fixed height, padding and
  // line height center it in the pill.
  field: {
    height: 112,
    paddingVertical: 30,
    lineHeight: 40,
    fontSize: 30,
    color: colors.text,
    borderRadius: 48,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.38)',
    paddingLeft: 112,
    paddingRight: 32,
  },
});
