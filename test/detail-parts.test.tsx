// The detail page's parts that draw Lucide icons: the format line and a chosen row.
import {render} from '@testing-library/react-native';
import React from 'react';
import {Icon} from '../src/ui/icon';
import {Choices, FormatLine} from '../src/ui/screens/detail/parts';

test('the format line draws the core package icon names as Lucide icons', () => {
  const {UNSAFE_getAllByType} = render(
    <FormatLine
      parts={[
        {icon: 'tv', text: '1080p'},
        {icon: 'sun', text: 'HDR10'},
        {icon: 'vol', text: 'Stereo'},
        {icon: 'cc', text: 'English'},
      ]}
    />,
  );
  expect(UNSAFE_getAllByType(Icon).map((i) => i.props.name)).toEqual([
    'lucide:monitor',
    'lucide:sun',
    'lucide:volume-2',
    'lucide:captions',
  ]);
});

test('a chosen row shows a check beside its title and the others do not', () => {
  const {UNSAFE_getAllByType} = render(
    <Choices
      title="Versions"
      onClose={() => {}}
      rows={[
        {key: 'a', title: 'Original', selected: true},
        {key: 'b', title: 'Transcoded'},
      ]}
    />,
  );
  expect(UNSAFE_getAllByType(Icon).map((i) => i.props.name)).toEqual(['lucide:check']);
});
