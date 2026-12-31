// The app's root: the phase the model is in picks the screen, and anything
// nothing caught goes to the server's Logs. In the background no screen is shown.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {useKeplerAppStateManager} from '@amazon-devices/react-native-kepler';
import React, {useEffect, useMemo, useState} from 'react';
import {Text, View} from 'react-native';
import type {AppModel} from '../app/model';
import {Shown} from './focus';
import {ModelContext, useModel} from './model-context';
import {HouseholdChoiceScreen} from './screens/account/HouseholdChoice';
import {MismatchScreen, ServerScreen, UnencryptedScreen} from './screens/ServerScreen';
import {SignInScreen} from './screens/SignInScreen';
import {WhoScreen} from './screens/WhoScreen';
import {Shell} from './Shell';
import {colors, gutter, type, sheet} from './theme';

export function Root({model}: {model: AppModel}) {
  useEffect(() => {
    model.start().catch((e) => model.fail('launch', e, 'Rabbit Ears couldn’t start.'));
  }, [model]);
  const background = useBackground();
  useEffect(() => {
    model.setBackground(background);
  }, [model, background]);
  return (
    <ModelContext.Provider value={model}>
      <Shown.Provider value={!background}>
        <Phase />
      </Shown.Provider>
      <Notice />
    </ModelContext.Provider>
  );
}

/** Whether the platform has the app in the background; only 'background' is. */
function useBackground(): boolean {
  const states = useKeplerAppStateManager();
  const [background, setBackground] = useState(() => states.getCurrentState() === 'background');
  useEffect(() => {
    const sub = states.addEventListener('change', (s) => setBackground(s === 'background'));
    setBackground(states.getCurrentState() === 'background');
    return () => sub.remove();
  }, [states]);
  return background;
}

function Phase() {
  const model = useModel();
  const phase = model.phase;
  return useMemo(() => {
    switch (phase.kind) {
      case 'starting':
        return <View style={styles.page} />;
      case 'server':
        return <ServerScreen />;
      case 'unencrypted':
        return <UnencryptedScreen />;
      case 'sign-in':
        return <SignInScreen found={phase.found} />;
      case 'household':
        return (
          <HouseholdChoiceScreen
            households={phase.households}
            name={phase.name}
            plain={model.plain}
            choose={(h) => model.chooseHousehold(h)}
          />
        );
      case 'who':
        return <WhoScreen />;
      case 'browsing':
        return <Shell />;
      case 'mismatched':
        return <MismatchScreen />;
    }
  }, [phase, model]);
}

/** The last line the person should read, for a few seconds. */
function Notice() {
  const model = useModel();
  const notice = model.notice;
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => model.tell(undefined), 6000);
    return () => clearTimeout(t);
  }, [model, notice]);
  return notice ? (
    <View style={styles.notice} pointerEvents="none">
      <Text style={styles.noticeText}>{notice}</Text>
    </View>
  ) : null;
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground},
  notice: {
    position: 'absolute',
    bottom: 60,
    left: gutter,
    backgroundColor: colors.raised,
    borderRadius: 12,
    paddingHorizontal: 28,
    paddingVertical: 16,
  },
  noticeText: {color: colors.text, fontSize: type.body},
});
