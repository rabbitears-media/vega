// The card over a finished title's player: what plays next, a countdown while
// autoplay is on, and Play now, Cancel and the Autoplay switch.
import {NEXT_UP} from '@rabbit-ears/core/copy';
import React, {useEffect, useState} from 'react';
import {Text, View} from 'react-native';
import {countdown} from '../../../app/watch';
import {Button, FocusRow} from '../../focus';
import {colors, sheet} from '../../theme';

interface UpNextCardProps {
  /** What the card names: "Up next: title". */
  title: string;
  /** `5 of 27 in MCU Chronological` while it plays in a playlist or collection. */
  line?: string;
  autoplay: boolean;
  /** The person turned Autoplay on or off; the caller saves it for the profile. */
  onAutoplay: (on: boolean) => void;
  play: () => void;
  cancel: () => void;
  /** One second's wait; tests replace it. */
  wait?: () => Promise<void>;
}

export function UpNextCard(p: UpNextCardProps) {
  return (
    <View style={styles.card}>
      <Text numberOfLines={2} style={styles.title}>{`${NEXT_UP}: ${p.title}`}</Text>
      {p.line ? (
        <Text numberOfLines={1} style={styles.line}>
          {p.line}
        </Text>
      ) : null}
      <Countdown autoplay={p.autoplay} play={p.play} wait={p.wait} />
      <FocusRow style={styles.row}>
        <Button preferred playKey title="Play now" onPress={p.play} />
        <Button title="Cancel" onPress={p.cancel} />
        <Button
          title={p.autoplay ? 'Autoplay: On' : 'Autoplay: Off'}
          onPress={() => p.onAutoplay(!p.autoplay)}
        />
      </FocusRow>
    </View>
  );
}

/** "Plays in 10s", a second at a time while autoplay is on; alone drawn again each second. */
function Countdown(p: Pick<UpNextCardProps, 'autoplay' | 'play' | 'wait'>) {
  const [left, setLeft] = useState<number>();
  const {autoplay, play, wait} = p;
  useEffect(() => {
    let stopped = false;
    countdown(
      () => autoplay,
      (n) => !stopped && setLeft(n),
      wait ?? (() => new Promise((r) => setTimeout(r, 1000))),
      () => stopped,
    ).then((done) => done && play());
    return () => {
      stopped = true;
    };
  }, [autoplay, play, wait]);
  return left !== undefined ? <Text style={styles.line}>{`Plays in ${left}s`}</Text> : null;
}

const styles = sheet({
  card: {backgroundColor: colors.raised, borderRadius: 28, padding: 48, width: 1100, gap: 24},
  title: {color: colors.text, fontSize: 44, fontWeight: '500'},
  line: {color: colors.secondary, fontSize: 32},
  row: {flexDirection: 'row'},
});
