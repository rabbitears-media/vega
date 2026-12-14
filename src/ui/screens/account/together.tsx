// Watch Together on the screens that show it: the details actions with its
// row under them, or the lobby in their place; the banner over every screen
// that offers one this device is not in; and the parts the player draws.
import React, {useEffect, useMemo, useReducer, useRef, useState, type ReactNode} from 'react';
import {Image, Text, View} from 'react-native';
import {
  TogetherBannerModel,
  TogetherModel,
  togetherFor,
  type Member,
  type Together,
} from '../../../app/together';
import {playRoute} from '../../../app/watch';
import {Button, Focusable, FocusRow} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, type, sheet} from '../../theme';
import {Face} from './parts';
import {useReady} from '../../ready';

/** The Watch Together of the title for the active profile, kept current while the screen shows; none without a title. */
export function useTogether(itemId: string | undefined): TogetherModel | undefined {
  const model = useModel();
  const profileId = model.profile?.id;
  const together = useMemo(
    () => (profileId && itemId ? togetherFor({api: model.api, itemId, profileId}) : undefined),
    [model, itemId, profileId],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!together) return;
    const off = together.subscribe(redraw);
    const release = together.acquire();
    return () => {
      off();
      release();
    };
  }, [together]);
  return together;
}

/** The title's Watch Together on its details: a start heard while no player shows opens one at the shared place. */
export function useTogetherDetails(itemId: string): TogetherModel | undefined {
  const nav = useNav();
  const together = useTogether(itemId);
  useEffect(() => {
    if (!together) return;
    together.onStart = (positionMs) =>
      together.current &&
      nav.push(playRoute({id: itemId, positionMs, together: together.current.id}));
    return () => {
      together.onStart = undefined;
    };
  }, [together, nav, itemId]);
  return together;
}

/** A member's picture where the server names one, else the profile's initial on its color. */
export function MemberFace({member, size}: {member: Member; size: number}) {
  const model = useModel();
  return member.avatarUrl ? (
    <Image
      source={{uri: model.url(member.avatarUrl), headers: model.auth}}
      aria-label={member.name}
      style={{width: size, height: size, borderRadius: size / 2}}
    />
  ) : (
    <Face id={member.accountId} name={member.name} color={member.color} size={size} />
  );
}

/** A details page's actions with Watch Together's row under them, or the lobby in their place. */
export function TogetherActions(p: {together?: TogetherModel; children: ReactNode}) {
  const t = p.together;
  useReady(t?.inLobby ? 'together lobby' : t?.joinLabel ? 'together join' : false);
  return (
    <View>
      {t?.inLobby ? <Lobby together={t} /> : p.children}
      {t && !t.inLobby ? <Buttons together={t} /> : null}
      {t?.error ? <Text style={styles.error}>{t.error}</Text> : null}
    </View>
  );
}

function Buttons({together: t}: {together: TogetherModel}) {
  return (
    <FocusRow style={styles.buttons}>
      {t.joinLabel ? (
        <Button title={t.joinLabel} onPress={() => t.join()} />
      ) : t.syncLabel ? (
        <>
          <SyncChip text={t.syncLabel} />
          <Button title="Leave" onPress={() => t.leave()} />
        </>
      ) : null}
    </FocusRow>
  );
}

/** In place of the details actions until someone plays: who is here, Play Together and Leave. */
function Lobby({together: t}: {together: TogetherModel}) {
  return (
    <View>
      <View style={styles.card}>
        <Text style={styles.heading}>{t.lobbyHeading}</Text>
        <View style={styles.members}>
          {t.lobbyMembers.map(({name, member}, i) => (
            <View key={i} style={styles.member} testID={`lobby-member-${i}`}>
              <MemberFace member={member} size={44} />
              <Text style={styles.memberName}>{name}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.hint}>The lobby will stay open until someone presses play.</Text>
      </View>
      <FocusRow style={styles.buttons}>
        <Button title="Play Together" preferred onPress={() => t.playTogether()} />
        <Button title="Leave" onPress={() => t.leave()} />
      </FocusRow>
    </View>
  );
}

export function SyncChip({text}: {text: string}) {
  return (
    <View style={styles.chip} aria-label={text}>
      <Text style={styles.chipText}>{text}</Text>
    </View>
  );
}

/** "Helga paused" or "Helga left". */
export function MemberNotice({text}: {text: string}) {
  return (
    <View style={styles.notice} pointerEvents="none">
      <Text style={styles.noticeText}>{text}</Text>
    </View>
  );
}

/** The banner model for the active profile, asked again every 15 seconds while it shows. */
export function useTogetherBanner(): TogetherBannerModel | undefined {
  const model = useModel();
  const profileId = model.profile?.id;
  const banner = useMemo(
    () => (profileId ? new TogetherBannerModel({api: model.api, profileId}) : undefined),
    [model, profileId],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!banner) return;
    const off = banner.subscribe(redraw);
    banner.refresh();
    const timer = setInterval(() => banner.refresh(), 15000);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [banner]);
  return banner;
}

/**
 * Over every screen while no player is open: an open Watch Together this
 * device is not in. Join opens the title's details, which take this device
 * into the player when it already plays. Going away while one of its buttons
 * holds focus, it stays drawn as it was until onLeave has moved focus off it,
 * as the platform would otherwise hand focus to the first tab.
 */
export function TogetherBanner({onLeave}: {onLeave?: () => void}) {
  const nav = useNav();
  const banner = useTogetherBanner();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [held, setHeld] = useState(false);
  const last = useRef<{text: string; faces: Member[]}>(undefined);
  if (banner?.text) last.current = {text: banner.text, faces: banner.faces};
  const leaving = !banner?.text && held && !!onLeave;
  useEffect(() => {
    if (leaving) onLeave?.();
  }, [leaving, onLeave]);
  if (!banner || !last.current || !(banner.text || leaving)) return null;
  const {text, faces} = last.current;
  const join = async () => {
    const joined: Together | undefined = await banner.join();
    redraw();
    if (joined)
      nav.push({name: joined.kind === 'video' ? 'video' : 'detail', params: {id: joined.itemId}});
  };
  return (
    <FocusRow style={styles.banner} testID="together-banner">
      <View style={styles.faces}>
        {faces.slice(0, 3).map((m) => (
          <MemberFace key={m.accountId} member={m} size={64} />
        ))}
      </View>
      <Text style={styles.bannerText} numberOfLines={2}>
        {text}
      </Text>
      <Button
        title="Join"
        onPress={join}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      />
      <Button
        title="Dismiss"
        onPress={() => banner.dismiss()}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      />
      {banner.error ? <Text style={styles.error}>{banner.error}</Text> : null}
    </FocusRow>
  );
}

/** Backing out of a player others still watch. Keep Watching has the focus first. */
export function LeaveDialog(p: {
  text: string;
  keep: () => void;
  leave: () => void;
  endForAll: () => void;
}) {
  return (
    <View style={styles.scrim}>
      <View style={styles.dialog}>
        <Text style={styles.dialogTitle}>Leaving the player</Text>
        <Text style={styles.dialogBody}>{p.text}</Text>
        <Choice title="Keep Watching" preferred onPress={p.keep} />
        <Choice title="Leave Watch Together" onPress={p.leave} />
        <Choice title="End for All" danger onPress={p.endForAll} />
      </View>
    </View>
  );
}

function Choice(p: {title: string; preferred?: boolean; danger?: boolean; onPress: () => void}) {
  return (
    <Focusable
      label={p.title}
      hint={p.title}
      preferred={p.preferred}
      onPress={p.onPress}
      style={styles.choice}
      focusedStyle={styles.choiceFocused}>
      {(focused) => (
        <Text
          style={[
            styles.choiceText,
            p.danger && !focused && {color: colors.error},
            focused && {color: colors.ground},
          ]}>
          {p.title}
        </Text>
      )}
    </Focusable>
  );
}

/** What a device in the waiting list is doing. */
export const waitDetails = (status: string): string =>
  ({
    opening: '(opening the player)',
    starting: '(starting the stream)',
    buffering: '(buffering)',
    ready: '(ready)',
    not_responding: '(not responding)',
  }[status] ?? '');

type HoldDevice = NonNullable<Together['hold']>['devices'][number];

/** "Alex · Fire TV" in the waiting list: the profile, and its device when the server names that. */
export const waitName = (d: HoldDevice) => (d.deviceName ? `${d.name} · ${d.deviceName}` : d.name);

/** Over the paused player while a start waits for everyone: each device and how far along it is. */
export function WaitingCard({devices}: {devices: HoldDevice[]}) {
  return (
    <View style={styles.scrim} pointerEvents="none">
      <View style={styles.dialog}>
        <Text style={styles.dialogTitle}>Waiting for everyone</Text>
        <Text style={styles.dialogBody}>Playback starts when everyone is ready.</Text>
        {devices.map((d, i) => (
          <Text key={i} style={[styles.device, d.status === 'not_responding' && styles.faded]}>
            {`${d.status === 'ready' ? '✓' : '…'}  ${waitName(d)} ${waitDetails(d.status)}`}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = sheet({
  buttons: {flexDirection: 'row', alignItems: 'center', marginTop: 24},
  error: {color: colors.error, fontSize: type.body, marginTop: 24},
  card: {backgroundColor: colors.raised, borderRadius: 20, padding: 32, marginTop: 32},
  heading: {color: colors.accent, fontSize: type.body, fontWeight: '700'},
  members: {flexDirection: 'row', flexWrap: 'wrap', marginVertical: 20},
  member: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.ground,
    borderRadius: 28,
    paddingRight: 24,
    marginRight: 16,
    marginBottom: 12,
  },
  memberName: {color: colors.text, fontSize: type.body, fontWeight: '600', marginLeft: 12},
  hint: {color: colors.secondary, fontSize: type.body},
  chip: {
    backgroundColor: colors.raised,
    borderRadius: 28,
    paddingHorizontal: 22,
    paddingVertical: 10,
    marginRight: 20,
  },
  chipText: {color: colors.accent, fontSize: type.body, fontWeight: '700'},
  notice: {
    position: 'absolute',
    top: 80,
    alignSelf: 'center',
    backgroundColor: colors.raised,
    borderRadius: 28,
    padding: 24,
  },
  noticeText: {color: colors.text, fontSize: type.heading, fontWeight: '700'},
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.raised,
    paddingHorizontal: gutter,
    paddingVertical: 24,
  },
  faces: {flexDirection: 'row', marginRight: 24},
  bannerText: {color: colors.text, fontSize: type.body, fontWeight: '600', flex: 1},
  scrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {width: 820, backgroundColor: colors.raised, borderRadius: 28, padding: 48},
  dialogTitle: {color: colors.text, fontSize: type.heading, fontWeight: '700'},
  dialogBody: {color: colors.secondary, fontSize: type.body, marginTop: 8, marginBottom: 24},
  choice: {backgroundColor: colors.ground, borderRadius: 12, padding: 20, marginBottom: 16},
  choiceFocused: {backgroundColor: colors.focus},
  choiceText: {color: colors.text, fontSize: type.body, textAlign: 'center'},
  device: {color: colors.text, fontSize: type.body, marginVertical: 8},
  faded: {opacity: 0.45},
});
