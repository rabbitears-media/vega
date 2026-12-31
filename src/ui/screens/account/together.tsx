// Watch Together on the screens that show it: the details actions with its
// row under them, or the lobby in their place; the banner over every screen
// that offers one this device is not in; and the parts the player draws.
import {PLAY_TOGETHER, WATCH_TOGETHER} from '@rabbit-ears/core/copy';
import {HOLD_DETAILS, type HoldRow} from '@rabbit-ears/core/together';
import React, {
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {Image, Text, View} from 'react-native';
import {
  TogetherBannerModel,
  TogetherModel,
  bannerFor,
  togetherFor,
  type Member,
  type Together,
} from '../../../app/together';
import {playRoute} from '../../../app/watch';
import {Button, FocusRow, Shown} from '../../focus';
import {Icon} from '../../icon';
import {useModel, useSessionModel, useStaticModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, type, sheet} from '../../theme';
import {Choice, DialogCard, Face} from './parts';
import {useReady} from '../../ready';

/** The Watch Together of the title for the active profile, kept current while the screen shows; none without a title. */
export function useTogether(itemId: string | undefined): TogetherModel | undefined {
  const model = useSessionModel();
  const profileId = model.profile?.id;
  const shown = useContext(Shown);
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
  useEffect(() => (together && !shown ? together.pause() : undefined), [together, shown]);
  return together;
}

/**
 * The title's Watch Together on its details: a start heard while no player shows opens one at the
 * shared place, from the details shown, as another page of the title may be kept under them.
 */
export function useTogetherDetails(itemId: string): TogetherModel | undefined {
  const nav = useNav();
  const together = useTogether(itemId);
  const shown = useContext(Shown);
  useEffect(() => {
    if (!together || !shown) return;
    together.onStart = (positionMs) =>
      together.current &&
      nav.push(playRoute({id: itemId, positionMs, together: together.current.id}));
    return () => {
      together.onStart = undefined;
    };
  }, [together, nav, itemId, shown]);
  return together;
}

/** A member's picture where the server names one, else the profile's initial on its color. */
function MemberFace({member, size}: {member: Member; size: number}) {
  const source = useStaticModel().image(member.avatarUrl);
  return source ? (
    <Image
      source={source}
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

/** In place of the details actions until someone plays: who is here, Play together and Leave. */
function Lobby({together: t}: {together: TogetherModel}) {
  return (
    <View>
      <View style={styles.card}>
        <View style={styles.heading}>
          <Icon name="users" size={36} color={colors.accent} />
          <Text style={styles.headingText}>{t.lobbyHeading}</Text>
        </View>
        <View style={styles.members}>
          {t.lobbyMembers.map(({name, member}, i) => (
            <View key={i} style={styles.member} testID={`lobby-member-${i}`}>
              <MemberFace member={member} size={48} />
              <Text style={styles.memberName}>{name}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.hint}>The lobby will stay open until someone presses play.</Text>
      </View>
      <FocusRow style={styles.buttons}>
        <Button
          title={PLAY_TOGETHER}
          primary
          icon="play-filled"
          preferred
          onPress={() => t.playTogether()}
        />
        <Button title="Leave" onPress={() => t.leave()} />
      </FocusRow>
    </View>
  );
}

export function SyncChip({text}: {text: string}) {
  return (
    <View style={styles.chip} aria-label={text}>
      <Icon name="users" size={36} color={colors.ok} />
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

/** The banner model for the active profile, following Watch Together events while the app shows. */
function useTogetherBanner(): TogetherBannerModel | undefined {
  const model = useModel();
  const profileId = model.profile?.id;
  const shown = useContext(Shown);
  const banner = useMemo(
    () => (profileId ? bannerFor({api: model.api, profileId}) : undefined),
    [model, profileId],
  );
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!banner) return;
    const off = banner.subscribe(redraw);
    return () => {
      off();
    };
  }, [banner]);
  useEffect(() => (banner && shown ? banner.follow() : undefined), [banner, shown]);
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
  const banner = useTogetherBanner();
  // Drawn anew where onLeave comes or goes, so focus it held over one screen is not taken for the other's.
  return banner ? (
    <BannerView key={onLeave ? 'tabs' : 'pushed'} banner={banner} onLeave={onLeave} />
  ) : null;
}

function BannerView({banner, onLeave}: {banner: TogetherBannerModel; onLeave?: () => void}) {
  const nav = useNav();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [held, setHeld] = useState(false);
  const last = useRef<{text: string; faces: Member[]}>(undefined);
  if (banner.text) last.current = {text: banner.text, faces: banner.faces};
  const leaving = !banner.text && held && !!onLeave;
  useEffect(() => {
    if (leaving) onLeave?.();
  }, [leaving, onLeave]);
  if (!last.current || !(banner.text || leaving)) return null;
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
          <MemberFace key={m.accountId} member={m} size={56} />
        ))}
      </View>
      <Text style={styles.bannerText} numberOfLines={2}>
        {text}
      </Text>
      <Button
        title="Join"
        primary
        playKey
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
    <DialogCard title="Leaving the player" body={p.text}>
      <Choice title="Keep Watching" preferred onPress={p.keep} />
      <Choice title={`Leave ${WATCH_TOGETHER}`} onPress={p.leave} />
      <Choice title="End for All" danger onPress={p.endForAll} />
    </DialogCard>
  );
}

/** "Alex · Fire TV" in the waiting list: the profile, and its device when the server names that. */
const waitName = (d: HoldRow) => (d.deviceName ? `${d.name} · ${d.deviceName}` : d.name);

/** Over the paused player while a start waits for everyone: each device and how far along it is. */
export function WaitingCard({devices}: {devices: HoldRow[]}) {
  return (
    <DialogCard
      top
      passive
      title="Waiting for everyone"
      body="Playback starts when everyone is ready.">
      {devices.map((d, i) => (
        <View key={i} style={[styles.device, d.status === 'not_responding' && styles.faded]}>
          <Icon
            name={d.status === 'ready' ? 'check' : 'ellipsis'}
            size={type.body}
            color={colors.text}
          />
          <Text style={styles.deviceText}>{`${waitName(d)} (${HOLD_DETAILS[d.status]})`}</Text>
        </View>
      ))}
    </DialogCard>
  );
}

const styles = sheet({
  buttons: {flexDirection: 'row', alignItems: 'center', marginTop: 24},
  error: {color: colors.error, fontSize: type.body, marginTop: 24},
  card: {backgroundColor: colors.raised, borderRadius: 32, padding: 32, marginTop: 32, gap: 24},
  heading: {flexDirection: 'row', alignItems: 'center', gap: 16},
  headingText: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  members: {flexDirection: 'row', flexWrap: 'wrap', gap: 16},
  member: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.tonal,
    borderRadius: 40,
    padding: 8,
    paddingRight: 24,
    gap: 16,
  },
  memberName: {color: colors.text, fontSize: type.body, fontWeight: '500'},
  hint: {color: colors.dim, fontSize: 26},
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    minHeight: 76,
    backgroundColor: 'rgba(91,212,122,0.16)',
    borderRadius: 38,
    paddingHorizontal: 28,
    marginRight: 24,
  },
  chipText: {color: colors.ok, fontSize: type.body, fontWeight: '500'},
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
  faces: {flexDirection: 'row', gap: 4, marginRight: 24},
  bannerText: {color: colors.text, fontSize: type.body, flex: 1},
  device: {flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8},
  deviceText: {color: colors.text, fontSize: type.body},
  faded: {opacity: 0.45},
});
