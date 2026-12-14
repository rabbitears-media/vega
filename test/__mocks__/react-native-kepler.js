const React = require('react');
const {View} = require('react-native');

/** Every line a KPLogger wrote, tagged as on the device. */
const logged = [];
class KPLogger {
  constructor(tag) {
    this.tag = tag;
  }
  write(message) {
    logged.push(this.tag ? `[${this.tag}] ${message}` : message);
  }
  debug(m) {
    this.write(m);
  }
  info(m) {
    this.write(m);
  }
  warn(m) {
    this.write(m);
  }
  error(m) {
    this.write(m);
  }
}

module.exports = {
  TVFocusGuideView: React.forwardRef((props, ref) => React.createElement(View, {...props, ref})),
  KPLogger,
  logged,
};
