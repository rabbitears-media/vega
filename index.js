// Before anything imports @rabbit-ears/core, which needs Intl.DisplayNames as it loads.
import './src/player/intl';
import {AppRegistry} from 'react-native';
import {App} from './src/App';
import {name} from './app.json';

AppRegistry.registerComponent(name, () => App);
