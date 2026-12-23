// Settings: a row for each section, in groups, opening its page; a section's
// page holds its settings. Credits, What's new and Troubleshooting are screens
// of their own. The profile's settings save at once, in the
// replica and to the server; the device's own stay on the device.
import {CONTINUE_WATCHING} from '@rabbit-ears/core/copy';
import {language} from '@rabbit-ears/core/format';
import React, {useCallback, useEffect, useMemo, useReducer, useState, type ReactNode} from 'react';
import {Image, Text, View} from 'react-native';
import {
  SECTIONS,
  avatarControls,
  changeHomeRows,
  groups,
  householdPage,
  languageChoices,
  nextSkip,
  ProfileMemory,
  readProfile,
  rowLabel,
  savePreferences,
  trackLanguages,
  type Preferences as Patch,
  type ProfileSettings,
  type Section,
} from '../../../app/account';
import type {AppModel, Profile} from '../../../app/model';
import {PALETTE} from '@rabbit-ears/core/data';
import {Button, Focusable} from '../../focus';
import {Icon, type IconName} from '../../icon';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, sheet, type} from '../../theme';
import {
  Face,
  Group,
  Heading,
  Row,
  SectionRow,
  SettingsPage,
  detailColor,
  styles as parts,
  useBack,
} from './parts';

const ICONS: Record<Section, IconName> = {
  browsing: 'layout-grid',
  playback: 'circle-play',
  account: 'circle-user-round',
  household: 'house',
  device: 'tv',
  credits: 'scroll-text',
  troubleshooting: 'wrench',
  'whats-new': 'sparkles',
};

/** The glyph color of each group of sections, in order. */
const GROUP_TINTS = ['#7fb0e8', '#f2b33d', '#c7c7cc'];

/** The active profile's settings as the replica holds them, read again as it changes. */
function useSettings(model: AppModel) {
  const profile = model.profile;
  const replica = model.session?.replica;
  const [settings, setSettings] = useState<ProfileSettings>();
  const reload = useCallback(
    () =>
      profile &&
      readProfile(model, profile)
        .then(setSettings)
        .catch((e) => model.fail('preferences.read', e)),
    [model, profile],
  );
  useEffect(() => {
    reload();
    return replica?.subscribe((g) => g === 'household' && reload());
  }, [reload, replica]);
  return {settings, reload};
}

export function Preferences() {
  const model = useModel();
  const nav = useNav();
  const [section, setSection] = useState<Section>();
  const [picking, setPicking] = useState<'audio' | 'subtitle'>();
  const {settings, reload} = useSettings(model);
  const [error, setError] = useState<string>();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const memory = useMemo(() => new ProfileMemory(model.storage), [model]);
  const profile = model.profile;
  const kid = (settings?.kind ?? profile?.kind) === 'kid';
  const household = householdPage(model.me, profile);
  const open = (s: Section) =>
    s === 'whats-new' || s === 'troubleshooting' || s === 'credits'
      ? nav.push({name: s})
      : setSection(s);

  const back = useMemo(
    () =>
      picking ? () => setPicking(undefined) : section ? () => setSection(undefined) : undefined,
    [picking, section],
  );
  useBack(back);

  const save = (patch: Patch) => {
    if (!profile) return;
    setError(undefined);
    savePreferences(model, profile, patch)
      .then(() => model.refreshProfile())
      .then(() => reload())
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };

  if (!profile) return null;
  if (!section)
    return (
      <SettingsPage
        title="Settings"
        aside={
          <ProfileAside name={profile.name}>
            <Face id={profile.id} name={profile.name} color={profile.color} size={280} />
          </ProfileAside>
        }>
        {groups(kid, !!household).map((group, g) => (
          <Group key={g} testID={`group-${g}`}>
            {group.map((s, i) => (
              <SectionRow
                key={s}
                testID={`section-${s}`}
                title={SECTIONS[s].title}
                icon={ICONS[s]}
                tint={GROUP_TINTS[g]}
                last={i === group.length - 1}
                preferred={g === 0 && i === 0}
                onPress={() => open(s)}
              />
            ))}
          </Group>
        ))}
      </SettingsPage>
    );

  if (picking && settings)
    return (
      <LanguagePicker
        model={model}
        kind={picking}
        current={picking === 'audio' ? settings.audioLanguage : settings.subtitleLanguage}
        onPick={(code) => {
          setPicking(undefined);
          save(picking === 'audio' ? {audioLanguage: code} : {subtitleLanguage: code});
        }}
      />
    );

  return (
    <SettingsPage
      title={SECTIONS[section].title}
      detail={SECTIONS[section].detail}
      aside={
        section === 'account' && settings ? (
          <AvatarAside model={model} profile={profile} settings={settings} />
        ) : undefined
      }>
      {section === 'browsing' && settings ? (
        <>
          {settings.kind === 'adult' ? (
            <Row
              testID="hide-kids"
              preferred
              title="Hide kids’ content"
              on={settings.hideKidsContent}
              detail="Movies, shows and YouTube channels for kids stay out of your browsing."
              onPress={() => save({hideKidsContent: !settings.hideKidsContent})}
            />
          ) : null}
          <HomeRows settings={settings} onSave={(homeRows) => save({homeRows})} />
        </>
      ) : null}
      {section === 'playback' && settings ? (
        <>
          <Row
            testID="autoplay"
            preferred
            title="Autoplay"
            on={settings.autoplay}
            detail="Play what’s up next 10 seconds after a title ends."
            onPress={() => save({autoplay: !settings.autoplay})}
          />
          <Row
            testID="skip-forward"
            title="Skip forward"
            value={`${settings.skipForward} seconds`}
            detail="How far a click right on the remote jumps."
            onPress={() => save({skipForwardSeconds: nextSkip(settings.skipForward)})}
          />
          <Row
            testID="skip-back"
            title="Skip back"
            value={`${settings.skipBack} seconds`}
            detail="How far a click left on the remote jumps."
            onPress={() => save({skipBackSeconds: nextSkip(settings.skipBack)})}
          />
          <Row
            testID="audio-language"
            title="Audio language"
            value={settings.audioLanguage ? language(settings.audioLanguage) : 'Default'}
            detail="Plays this language’s audio when a title has it."
            onPress={() => setPicking('audio')}
          />
          <Row
            testID="subtitle-language"
            title="Subtitle language"
            value={settings.subtitleLanguage ? language(settings.subtitleLanguage) : 'Default'}
            detail="Shows this language’s subtitles when the audio is in another."
            onPress={() => setPicking('subtitle')}
          />
        </>
      ) : null}
      {section === 'account' && settings ? (
        <AvatarCard model={model} profile={profile} settings={settings} onSave={save} />
      ) : null}
      {section === 'device' ? (
        <>
          <Row
            testID="remember"
            preferred
            title="Remember profile"
            on={memory.remember}
            detail="Open as the last profile used on this Fire TV, without Who’s watching."
            onPress={() => {
              memory.remember = !memory.remember;
              redraw();
            }}
          />
          {memory.remember ? (
            <Row
              testID="skip-pin"
              title="Skip PIN"
              on={memory.skipPin}
              detail="Don’t ask for that profile’s PIN when Rabbit Ears opens."
              onPress={() => {
                memory.skipPin = !memory.skipPin;
                redraw();
              }}
            />
          ) : null}
        </>
      ) : null}
      {section === 'household' && household ? (
        <>
          <Text style={styles.householdName}>{household.name}</Text>
          <Text style={styles.note}>Renamed and managed on a phone, a tablet or the web.</Text>
          <Members title="Adults" members={household.adults} />
          <Members title="Kids" members={household.kids} />
        </>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </SettingsPage>
  );
}

/** The large avatar over the profile's name, in the page's left column. */
function ProfileAside(p: {name: string; children: ReactNode}) {
  return (
    <>
      {p.children}
      <Text style={styles.profileName}>{p.name}</Text>
    </>
  );
}

/** The profile's avatar: its Gravatar picture, else its monogram. */
function AvatarAside(p: {model: AppModel; profile: Profile; settings: ProfileSettings}) {
  const {profile, settings} = p;
  const show = avatarControls(!!p.model.me?.gravatar, settings.kind, settings.useGravatar);
  const picture = !show.colors ? p.model.image(profile.avatarUrl) : undefined;
  return (
    <ProfileAside name={profile.name}>
      <View testID="account-avatar">
        {picture ? (
          <Image source={picture} aria-label={profile.name} style={styles.picture} />
        ) : (
          <Face
            id={profile.id}
            name={profile.name}
            color={settings.color ?? profile.color}
            size={280}
          />
        )}
      </View>
    </ProfileAside>
  );
}

/**
 * The adult's Gravatar switch while the server offers Gravatar, and the monogram's colors
 * whenever no Gravatar picture stands in for it.
 */
function AvatarCard(p: {
  model: AppModel;
  profile: Profile;
  settings: ProfileSettings;
  onSave: (patch: Patch) => void;
}) {
  const {profile, settings} = p;
  const show = avatarControls(!!p.model.me?.gravatar, settings.kind, settings.useGravatar);
  const color = settings.color ?? profile.color;
  return (
    <Group testID="account-card">
      {show.gravatar ? (
        <Row
          testID="use-gravatar"
          preferred
          last={!show.colors}
          title="Use Gravatar"
          on={settings.useGravatar}
          onPress={() => p.onSave({useGravatar: !settings.useGravatar})}
        />
      ) : null}
      {show.colors ? (
        <View style={styles.colors}>
          <Text style={styles.colorsTitle}>Monogram color</Text>
          <View style={styles.swatches}>
            {PALETTE.map(([hex, name], i) => (
              <Focusable
                key={hex}
                testID={`color-${hex.slice(1)}`}
                label={name}
                hint="Monogram color"
                preferred={!show.gravatar && i === 0}
                onPress={() => p.onSave({color: hex})}
                style={[styles.swatch, {backgroundColor: hex}]}
                focusedStyle={styles.swatchFocused}>
                {() =>
                  hex.toLowerCase() === color?.toLowerCase() ? (
                    <Icon name="check" size={40} color="#fff" />
                  ) : null
                }
              </Focusable>
            ))}
          </View>
        </View>
      ) : null}
    </Group>
  );
}

/** Each of Home's rows: a press turns it on or off, and the arrows beside it move it. */
function HomeRows(p: {
  settings: ProfileSettings;
  onSave: (rows: ProfileSettings['homeRows']) => void;
}) {
  const rows = p.settings.homeRows;
  return (
    <View>
      <Heading text="Home rows" />
      {rows.map((row, i) => (
        <View key={row.kind} style={styles.homeRow}>
          <View style={styles.homeToggle}>
            <Row
              testID={`home-${row.kind}`}
              title={rowLabel(row.kind)}
              on={row.enabled}
              onPress={() => p.onSave(changeHomeRows(rows, i, 'toggle'))}
            />
          </View>
          <Button
            testID={`home-${row.kind}-up`}
            title={`Move ${rowLabel(row.kind)} up`}
            icon="chevron-up"
            iconOnly
            disabled={i === 0}
            onPress={() => p.onSave(changeHomeRows(rows, i, 'up'))}
          />
          <Button
            testID={`home-${row.kind}-down`}
            title={`Move ${rowLabel(row.kind)} down`}
            icon="chevron-down"
            iconOnly
            disabled={i === rows.length - 1}
            onPress={() => p.onSave(changeHomeRows(rows, i, 'down'))}
          />
        </View>
      ))}
      <Text style={styles.note}>{`${CONTINUE_WATCHING} is always first.`}</Text>
    </View>
  );
}

function Members(p: {
  title: string;
  members: {id: string; name: string; color?: string; pending: boolean}[];
}) {
  if (!p.members.length) return null;
  return (
    <View>
      <Heading text={p.title} />
      {p.members.map((m) => (
        <Focusable
          key={m.id}
          label={m.pending ? `${m.name}, invited` : m.name}
          hint="Scrolls"
          onPress={() => {}}
          style={styles.member}
          focusedStyle={parts.rowFocused}>
          {(lit) => (
            <>
              <Face id={m.id} name={m.name} color={m.color} size={80} />
              <View style={styles.memberText}>
                <Text style={[parts.rowTitle, lit && parts.onLight]}>{m.name}</Text>
                {m.pending ? (
                  <Text style={[parts.rowDetail, {color: detailColor(lit)}]}>Invited</Text>
                ) : null}
              </View>
            </>
          )}
        </Focusable>
      ))}
    </View>
  );
}

/** The audio or subtitle language: Default, then the library’s, with the profile’s own kept. */
function LanguagePicker(p: {
  model: AppModel;
  kind: 'audio' | 'subtitle';
  current?: string;
  onPick: (code: string) => void;
}) {
  const [listed, setListed] = useState<string[]>();
  const {model, kind} = p;
  useEffect(() => {
    let live = true;
    trackLanguages(model.api).then((l) => live && setListed(l?.[kind]));
    return () => {
      live = false;
    };
  }, [model, kind]);
  const codes = languageChoices(listed, p.current);
  return (
    <SettingsPage title={kind === 'audio' ? 'Audio language' : 'Subtitle language'}>
      <Row
        testID="language-default"
        title="Default"
        selected={!p.current}
        preferred
        onPress={() => p.onPick('')}
      />
      {codes.map((code) => (
        <Row
          key={code}
          testID={`language-${code}`}
          title={language(code)}
          selected={code.toLowerCase() === p.current?.toLowerCase()}
          onPress={() => p.onPick(code)}
        />
      ))}
    </SettingsPage>
  );
}

const styles = sheet({
  picture: {width: 280, height: 280, borderRadius: 140},
  colors: {gap: 22, paddingTop: 26, paddingBottom: 30, paddingHorizontal: 28},
  colorsTitle: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  swatches: {flexDirection: 'row', flexWrap: 'wrap', gap: 26},
  swatch: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchFocused: {borderWidth: 6, borderColor: colors.focus, transform: [{scale: 1.15}]},
  profileName: {color: colors.text, fontSize: type.heading, fontWeight: '600'},
  householdName: {color: colors.text, fontSize: type.body, fontWeight: '600', marginLeft: 28},
  note: {color: colors.secondary, fontSize: type.body, marginTop: 16, marginLeft: 28},
  homeRow: {flexDirection: 'row', alignItems: 'center'},
  homeToggle: {flex: 1, marginRight: 24},
  member: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 24,
    paddingVertical: 12,
    paddingHorizontal: 28,
    borderRadius: 20,
  },
  memberText: {flex: 1},
  error: {color: colors.accent, fontSize: type.body, marginTop: 16, marginLeft: 28},
});
