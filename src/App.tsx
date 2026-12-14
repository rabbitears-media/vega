import {Reporter} from '@rabbit-ears/core/report';
import React from 'react';
import {Platform} from 'react-native';
import {AppModel} from './app/model';
import {deviceFolder} from './platform/folder';
import {deviceStorage} from './platform/storage';
import {Root} from './ui/App';

const reporter = new Reporter(Date.now, () => `Vega OS ${Platform.Version}`);

// Whatever nothing caught reaches the server's Logs before the platform's own handler.
const errors = (globalThis as {ErrorUtils?: ErrorUtilsLike}).ErrorUtils;
interface ErrorUtilsLike {
  getGlobalHandler(): (e: unknown, fatal?: boolean) => void;
  setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void;
}
if (errors) {
  const prior = errors.getGlobalHandler();
  errors.setGlobalHandler((e, fatal) => {
    reporter.report(fatal ? 'crash' : 'uncaught', e);
    prior(e, fatal);
  });
}

const model = new AppModel({
  storage: deviceStorage(),
  folder: deviceFolder(),
  reporter,
  deviceModel: 'Fire TV',
});

export const App = () => <Root model={model} />;
