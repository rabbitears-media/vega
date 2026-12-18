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
import {Button, Focusable} from '../../focus';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, sheet, type} from '../../theme';
import {Face, Heading, Row, SettingsPage, detailColor, styles as parts, useBack} from './parts';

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
        header={
          <View style={styles.profile}>
            <Face id={profile.id} name={profile.name} color={profile.color} size={112} />
            <Text style={styles.profileName}>{profile.name}</Text>
          </View>
        }>
        {sections(kid, !!household).map((s, i) => (
          <Row
            key={s}
            testID={`section-${s}`}
            title={SECTIONS[s].title}
            summary={sectionSummary(s, settings, memory, household?.name)}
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
        <View style={styles.session}>
          <Row title="Switch profile" onPress={() => model.switchProfile()} />
          <Row title="Sign out" danger onPress={() => model.signOut()} />
        </View>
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
            icon="up"
            iconOnly
            disabled={i === 0}
            onPress={() => p.onSave(changeHomeRows(rows, i, 'up'))}
          />
          <Button
            testID={`home-${row.kind}-down`}
            title={`Move ${rowLabel(row.kind)} down`}
            icon="down"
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
  profile: {flexDirection: 'row', alignItems: 'center', gap: 32, paddingLeft: 28, marginBottom: 12},
  profileName: {color: colors.text, fontSize: type.body, fontWeight: '600'},
  session: {marginTop: 40},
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
