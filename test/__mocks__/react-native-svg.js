// The SVG library's native views are the device's; in Node each element is a plain View.
const React = require('react');
const {View} = require('react-native');

const element = (name) => {
  const C = (props) => React.createElement(View, {testID: props.testID}, props.children);
  C.displayName = name;
  return C;
};

module.exports = {
  __esModule: true,
  default: element('Svg'),
  Svg: element('Svg'),
  Path: element('Path'),
  Rect: element('Rect'),
  Circle: element('Circle'),
  Ellipse: element('Ellipse'),
  Line: element('Line'),
  Polyline: element('Polyline'),
  Polygon: element('Polygon'),
  Defs: element('Defs'),
  LinearGradient: element('LinearGradient'),
  Stop: element('Stop'),
};
