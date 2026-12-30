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

/** The mounted useTVEventHandler callbacks; `remote` sends a key to each, as the platform does. */
const tvHandlers = new Set();
/** How many times a useTVEventHandler callback has been registered, as the platform counts native listeners. */
const registered = {count: 0};
function useTVEventHandler(h) {
  React.useEffect(() => {
    registered.count++;
    tvHandlers.add(h);
    return () => tvHandlers.delete(h);
  }, [h]);
}
const remote = (e) => [...tvHandlers].forEach((h) => h(e));

/** The app's state as the platform reports it; `appState` changes it, telling each 'change' listener. */
let current = 'active';
const stateListeners = new Set();
const stateManager = {
  getCurrentState: () => current,
  addEventListener: (event, callback) => {
    const listener = (e) => event === 'change' && callback(e);
    stateListeners.add(listener);
    return {remove: () => stateListeners.delete(listener)};
  },
};
const appState = (state) => {
  current = state;
  [...stateListeners].forEach((l) => l(state));
};

module.exports = {
  useTVEventHandler,
  remote,
  useKeplerAppStateManager: () => stateManager,
  appState,
  registered,
  TVFocusGuideView: React.forwardRef((props, ref) => React.createElement(View, {...props, ref})),
  KPLogger,
  logged,
};
