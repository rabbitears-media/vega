// What the Requests screens share: a status as a tag, the wording for a server out of reach, and
// the hooks that draw a model again as it changes and read it again as requests change.
import {TRY_AGAIN} from '@rabbit-ears/core/copy';
import React, {useContext, useEffect, useReducer, useRef} from 'react';
import {Text, View} from 'react-native';
import {NEEDS_CONNECTION} from '../../../app/account';
import {
  STATUS_LABEL,
  followRequests,
  type RequestsOptions,
  type Status,
} from '../../../app/requests';
import type {AppModel} from '../../../app/model';
import {Button, Shown} from '../../focus';
import {colors, sheet, type} from '../../theme';

/** The color of each status, as every client draws it. */
export const STATUS_COLOR: Record<Status, string> = {
  pending: '#f2b33d',
  approved: '#f2f2f7',
  processing: '#64a8ff',
  failed: '#ff6b6b',
  declined: '#98989d',
  available: '#5bd47a',
};

/** A status as a tag, beside a title. */
export function Stat(p: {status: Status}) {
  const color = STATUS_COLOR[p.status];
  return (
    <View
      accessible
      aria-label={STATUS_LABEL[p.status]}
      style={[styles.stat, {backgroundColor: `${color}2e`}]}>
      <Text style={[styles.statText, {color}]}>{STATUS_LABEL[p.status]}</Text>
    </View>
  );
}

/** A status where a button would be, as a request's page shows where Request was. */
export function State(p: {status: Status}) {
  const color = STATUS_COLOR[p.status];
  return (
    <View accessible aria-label={STATUS_LABEL[p.status]} style={styles.state}>
      <Text style={[styles.stateText, {color}]}>{STATUS_LABEL[p.status]}</Text>
    </View>
  );
}

/** What a screen says while the server does not answer, with a way to ask again. */
export function Offline(p: {onRetry?: () => void}) {
  return (
    <View style={styles.offline}>
      <Text style={styles.offlineText}>{NEEDS_CONNECTION}</Text>
      {p.onRetry ? <Button title={TRY_AGAIN} onPress={p.onRetry} /> : null}
    </View>
  );
}

/** Draws again on each change of a model. */
export function useStore(store: {subscribe(l: () => void): () => void} | undefined) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store?.subscribe(redraw), [store]);
}

/** What the models read of the app: its server, the replica of the profile, and what to do when requests turn off. */
export function optionsOf(model: AppModel): RequestsOptions {
  return {
    api: model.api,
    replica: model.session?.replica,
    profileId: model.profile?.id,
    off: () => {
      model.refreshProfile().catch(() => {});
    },
  };
}

/**
 * Reads again as the server's request events say, only while the screen shows, and once each time
 * it shows again, for what it missed.
 */
export function useFollow(model: AppModel, refresh: () => void) {
  const shown = useContext(Shown);
  const latest = useRef(refresh);
  latest.current = refresh;
  const first = useRef(true);
  useEffect(() => {
    if (!shown) return;
    // The screen's own load reads first.
    if (first.current) first.current = false;
    else latest.current();
    return followRequests(model.api, () => latest.current());
  }, [model, shown]);
}

const styles = sheet({
  stat: {borderRadius: 8, paddingHorizontal: 14, paddingVertical: 4},
  statText: {fontSize: 24, fontWeight: '600', lineHeight: 32},
  state: {
    alignSelf: 'flex-start',
    minHeight: 76,
    justifyContent: 'center',
    paddingHorizontal: 32,
    borderRadius: 12,
    backgroundColor: colors.tonal,
  },
  stateText: {fontSize: type.body, fontWeight: '700'},
  offline: {flexDirection: 'row', alignItems: 'center', gap: 32},
  offlineText: {color: colors.dim, fontSize: type.body},
});
