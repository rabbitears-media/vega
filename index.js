import {AppRegistry} from 'react-native';
import {App} from './src/App';
import {name} from './app.json';
import {relogReady} from './src/ui/ready';

AppRegistry.registerComponent(name, () => App);
// Late enough that the device log keeps it.
setTimeout(relogReady, 3000);
