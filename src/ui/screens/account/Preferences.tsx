// Preferences: a row for each section with what it is set to, opening its
// page; a section's page holds its settings. What's new and Troubleshooting
// are screens of their own. The profile's settings save at once, in the
// replica and to the server; the device's own stay on the device.
import {CONTINUE_WATCHING} from '@rabbit-ears/core/copy';
import {language} from '@rabbit-ears/core/format';
import React, {useCallback, useEffect, useMemo, useReducer, useState} from 'react';
import {Text, View} from 'react-native';
import {
  SECTIONS,
  changeHomeRows,
  householdPage,
  languageChoices,
  nextSkip,
  ProfileMemory,
  readProfile,
  rowLabel,
  savePreferences,
  sectionSummary,
  sections,
  trackLanguages,
  type Preferences as Patch,
  type ProfileSettings,
  type Section,
} from '../../../app/account';
import type {AppModel} from '../../../app/model';
import {Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, sheet, type} from '../../theme';
import {Face, Row, SettingsPage, styles as parts, useBack} from './parts';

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
      .then(() => reload())
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };

  if (!profile) return null;
  if (!section)
    return (
      <SettingsPage
        title="Preferences"
        detail={profile.name}
        side={<Face id={profile.id} name={profile.name} color={profile.color} size={300} />}>
        {sections(kid, !!household).map((s, i) => (
          <Row
            key={s}
            testID={`section-${s}`}
            title={SECTIONS[s].title}
            value={sectionSummary(s, settings, memory, household?.name)}
            preferred={i === 0}
            onPress={() =>
              s === 'whats-new'
                ? nav.push({name: 'whats-new'})
                : s === 'troubleshooting'
                ? nav.push({name: 'troubleshooting'})
                : setSection(s)
            }
          />
        ))}
        <Row title="Switch profile" onPress={() => model.switchProfile()} />
        <Row title="Sign out" danger onPress={() => model.signOut()} />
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
    <SettingsPage title={SECTIONS[section].title} detail={SECTIONS[section].detail}>
      {section === 'browsing' && settings ? (
        <>
          {settings.kind === 'adult' ? (
            <Row
              testID="hide-kids"
              preferred
              title="Hide kids’ content"
              value={settings.hideKidsContent ? 'On' : 'Off'}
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
            value={settings.autoplay ? 'On' : 'Off'}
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
      {section === 'device' ? (
        <>
          <Row
            testID="remember"
            preferred
            title="Remember profile"
            value={memory.remember ? 'On' : 'Off'}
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
              value={memory.skipPin ? 'On' : 'Off'}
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
          <Members title="Adults" members={household.adults} />
          <Members title="Kids" members={household.kids} />
        </>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </SettingsPage>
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
      <Text style={styles.subheading}>Home</Text>
      {rows.map((row, i) => (
        <View key={row.kind} style={styles.homeRow}>
          <View style={styles.homeToggle}>
            <Row
              testID={`home-${row.kind}`}
              title={rowLabel(row.kind)}
              value={row.enabled ? 'On' : 'Off'}
              onPress={() => p.onSave(changeHomeRows(rows, i, 'toggle'))}
            />
          </View>
          <Arrow
            testID={`home-${row.kind}-up`}
            label={`Move ${rowLabel(row.kind)} up`}
            glyph="▲"
            disabled={i === 0}
            onPress={() => p.onSave(changeHomeRows(rows, i, 'up'))}
          />
          <Arrow
            testID={`home-${row.kind}-down`}
            label={`Move ${rowLabel(row.kind)} down`}
            glyph="▼"
            disabled={i === rows.length - 1}
            onPress={() => p.onSave(changeHomeRows(rows, i, 'down'))}
          />
        </View>
      ))}
      <Text style={parts.rowDetail}>{CONTINUE_WATCHING} is always first.</Text>
    </View>
  );
}

function Arrow(p: {
  testID: string;
  label: string;
  glyph: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Focusable
      testID={p.testID}
      label={p.label}
      hint={p.label}
      disabled={p.disabled}
      onPress={p.onPress}
      style={styles.arrow}
      focusedStyle={parts.rowFocused}>
      {(focused) => (
        <Text style={[parts.rowTitle, focused && parts.rowTitleFocused, p.disabled && parts.dim]}>
          {p.glyph}
        </Text>
      )}
    </Focusable>
  );
}

function Members(p: {
  title: string;
  members: {id: string; name: string; color?: string; pending: boolean}[];
}) {
  if (!p.members.length) return null;
  return (
    <View>
      <Text style={styles.subheading}>{p.title}</Text>
      {p.members.map((m) => (
        <View
          key={m.id}
          style={styles.member}
          aria-label={m.pending ? `${m.name}, invited` : m.name}>
          <Face id={m.id} name={m.name} color={m.color} size={80} />
          <Text style={styles.memberName}>{m.name}</Text>
          {m.pending ? <Text style={parts.rowValue}>Invited</Text> : null}
        </View>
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
        value={p.current ? undefined : '✓'}
        preferred
        onPress={() => p.onPick('')}
      />
      {codes.map((code) => (
        <Row
          key={code}
          testID={`language-${code}`}
          title={language(code)}
          value={code.toLowerCase() === p.current?.toLowerCase() ? '✓' : undefined}
          onPress={() => p.onPick(code)}
        />
      ))}
    </SettingsPage>
  );
}

const styles = sheet({
  householdName: {color: colors.text, fontSize: type.heading, fontWeight: '700', marginBottom: 20},
  subheading: {color: colors.secondary, fontSize: type.body, marginVertical: 16},
  homeRow: {flexDirection: 'row', alignItems: 'flex-start'},
  homeToggle: {flex: 1, marginRight: 16},
  arrow: {
    width: 96,
    height: 72,
    marginRight: 16,
    borderRadius: 12,
    backgroundColor: colors.raised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  member: {flexDirection: 'row', alignItems: 'center', marginBottom: 16},
  memberName: {color: colors.text, fontSize: type.body, fontWeight: '600', flex: 1, marginLeft: 24},
  error: {color: colors.error, fontSize: type.body, marginTop: 16},
});
