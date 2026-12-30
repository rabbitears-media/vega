// Settings, laid out as Roku's: a panel of the sections and, dimmed beside it,
// what the focused one holds; Right or Select moves a level in, sliding the
// panels left (a section's rows, then the choices a row opens), and Left or
// Back moves a level out, Back from the sections leaving. Credits, What's new
// and Troubleshooting open screens of their own. The profile's settings save
// at once, in the replica and to the server; the device's own stay on it.
// eslint-disable-next-line @amazon-devices/kepler/sdl-package-version-check-imports
import {TVFocusGuideView} from '@amazon-devices/react-native-kepler';
import {CONTINUE_WATCHING} from '@rabbit-ears/core/copy';
import React, {memo, useCallback, useEffect, useMemo, useReducer, useRef, useState} from 'react';
import {Dimensions, Image, ScrollView, Text, View} from 'react-native';
import {
  SECTIONS,
  avatarControls,
  groups,
  householdPage,
  ProfileMemory,
  readProfile,
  savePreferences,
  trackLanguages,
  type Preferences as Patch,
  type ProfileSettings,
  type Section,
} from '../../../app/account';
import type {AppModel, Profile} from '../../../app/model';
import {
  crumbs,
  enter,
  focus,
  gridMove,
  leave,
  opened,
  opensScreen,
  panels,
  rowChoices,
  sectionRows,
  startAt,
  GRID_COLUMNS,
  type Choice,
  type RowsInput,
  type SettingRow,
  type SettingsNav,
} from '../../../app/settings';
import {Focusable} from '../../focus';
import {Icon, type IconName} from '../../icon';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, sheet, type} from '../../theme';
import {Face, Heading, Row, SectionRow, useBack, useRemote, useStable} from './parts';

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

/**
 * Reads /me for the avatar the server alone derives from useGravatar, once the
 * queued save has reached it; /me answers with the old setting before.
 */
async function rereadAvatar(model: AppModel, patch: Patch) {
  if (patch.useGravatar === undefined) return;
  if (model.session && (await model.session.queue.flush()).kind !== 'done') return;
  await model.refreshProfile();
}

/** The glyph color of each group of sections, in order. */
const GROUP_TINTS = ['#7fb0e8', '#f2b33d', '#c7c7cc'];

/** The active profile's settings as the replica holds them, read again as it changes. */
function useSettings(model: AppModel) {
  // Keyed on who the profile is, not its object, which every /me read replaces.
  const id = model.profile?.id;
  const kind = model.profile?.kind;
  const replica = model.session?.replica;
  const [settings, setSettings] = useState<ProfileSettings>();
  const reload = useCallback(() => {
    const profile = model.profile;
    return (
      profile &&
      readProfile(model, profile)
        .then(setSettings)
        .catch((e) => model.fail('preferences.read', e))
    );
  }, [model]);
  useEffect(() => {
    reload();
    return replica?.subscribe((g) => g === 'household' && reload());
  }, [reload, replica, id, kind]);
  return {settings, reload};
}

/** The library's languages, for the language rows' choices; none when the server can't say. */
function useLanguages(model: AppModel) {
  const [languages, setLanguages] = useState<RowsInput['languages']>();
  useEffect(() => {
    let live = true;
    trackLanguages(model.api).then((l) => live && setLanguages(l));
    return () => {
      live = false;
    };
  }, [model]);
  return languages;
}

export function Preferences() {
  const model = useModel();
  const nav = useNav();
  const profile = model.profile;
  const {settings, reload} = useSettings(model);
  const languages = useLanguages(model);
  const [error, setError] = useState<string>();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const memory = useMemo(() => new ProfileMemory(model.storage), [model]);
  const kid = (settings?.kind ?? profile?.kind) === 'kid';
  const household = householdPage(model.me, profile);
  const sections = groups(kid, !!household);
  const [at, setAt] = useState<SettingsNav>(() => startAt(sections[0][0]));
  // Left and Right are this screen's only while one of its rows holds focus: the
  // key of that row, kept until that same row blurs, as a level's new row may
  // take focus before the old one's blur arrives.
  const ours = useRef<string | undefined>(undefined);

  const input: RowsInput | undefined =
    profile && settings
      ? {
          name: profile.name,
          settings: {...settings, color: settings.color ?? profile.color},
          gravatar: !!model.me?.gravatar,
          remember: memory.remember,
          skipPin: memory.skipPin,
          skipSegments: !!model.me?.skipSegments,
          household,
          languages,
        }
      : undefined;

  const out = leave(at);
  const back = useStable(() => out && setAt(out));
  useBack(out ? back : undefined);

  const openScreen = (s: Section) => {
    opened(s);
    nav.push({name: s});
  };
  const inward = () => {
    if (at.level === 0 && opensScreen(at.section)) openScreen(at.section);
    else if (input) setAt(enter(at, input));
  };
  useRemote((e) => {
    if (e.eventKeyAction !== 0 || !ours.current) return;
    // The color grid moves within itself and leaves on its own Left.
    if (at.level === 2 && at.row === 'monogram-color') return;
    if (e.eventType === 'right') inward();
    else if (e.eventType === 'left' && out) back();
  });

  const save = (patch: Patch) => {
    if (!profile) return;
    setError(undefined);
    savePreferences(model, profile, patch)
      .then(() => rereadAvatar(model, patch))
      .then(() => reload())
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };

  const toggle = (row: SettingRow) => {
    if (row.key === 'remember') memory.remember = !memory.remember;
    else if (row.key === 'skip-pin') memory.skipPin = !memory.skipPin;
    else if (row.key === 'hide-kids') return save({hideKidsContent: !row.on});
    else if (row.key === 'autoplay') return save({autoplay: !row.on});
    else if (row.key === 'use-gravatar') return save({useGravatar: !row.on});
    redraw();
  };

  // Stable, so a memoized row hearing them draws again only for its own changes.
  const hold = useCallback((key: string) => {
    ours.current = key;
  }, []);
  const release = useCallback((key: string) => {
    if (ours.current === key) ours.current = undefined;
  }, []);
  const focusRow = useCallback(
    (key: string) => {
      hold(key);
      setAt((a) => focus(a, key));
    },
    [hold],
  );
  const pressRow = useStable((row: SettingRow) => {
    if (row.kind === 'toggle') toggle(row);
    else if (input) setAt(enter({...at, row: row.key}, input));
  });
  const pressSection = useStable((s: Section) => {
    if (opensScreen(s)) openScreen(s);
    else if (input) setAt(enter({level: 0, section: s}, input));
  });

  if (!profile) return null;
  const view = input ? panels(at, input) : undefined;

  const rowsPanel = (section: Section, active: boolean) =>
    input ? (
      <Rows
        rows={sectionRows(section, input)}
        active={active}
        preferred={view?.preferred}
        profile={profile}
        input={input}
        model={model}
        onFocus={focusRow}
        onBlur={release}
        onPress={pressRow}
      />
    ) : null;

  const openRow =
    input && at.row ? sectionRows(at.section, input).find((r) => r.key === at.row) : undefined;

  return (
    <View style={styles.page}>
      {at.level === 0 ? (
        <View testID="settings-header" style={styles.header}>
          <Avatar model={model} profile={profile} settings={settings} size={120} />
          <View>
            <Text style={styles.title}>Settings</Text>
            <Text style={styles.profileName}>{profile.name}</Text>
          </View>
        </View>
      ) : (
        <Crumbs names={input ? crumbs(at, input) : ['Settings']} />
      )}
      <View style={styles.panels}>
        <Panel
          key={`left-${Math.min(at.level, 1)}-${at.level === 2}`}
          testID="panel-left"
          active={view?.active !== 'right'}
          style={at.level === 0 ? styles.narrow : styles.wide}>
          {at.level === 0
            ? sections.map((group, g) => (
                <View key={g} testID={`group-${g}`}>
                  {g > 0 ? <View testID="group-rule" style={styles.groupRule} /> : null}
                  {group.map((s, i) => (
                    <SectionItem
                      key={s}
                      section={s}
                      tint={GROUP_TINTS[g]}
                      last={i === group.length - 1}
                      preferred={view?.preferred === `section-${s}`}
                      onFocus={focusRow}
                      onBlur={release}
                      onPress={pressSection}
                    />
                  ))}
                </View>
              ))
            : rowsPanel(at.section, view?.active === 'left')}
        </Panel>
        {view?.right && input ? (
          <Panel
            key={`right-${view.right}-${view.active}`}
            testID="panel-right"
            active={view.active === 'right'}
            dim={view.active !== 'right'}
            style={styles.fill}>
            {view.right === 'rows' ? (
              rowsPanel(at.section, false)
            ) : (
              <>
                <ChoicesHeading label={openRow?.label ?? ''} open={view.active === 'right'} />
                {at.row === 'monogram-color' ? (
                  <ColorGrid
                    choices={rowChoices(at.row, input)}
                    active={view.active === 'right'}
                    onChoose={(c) => save(c.patch)}
                    onOut={back}
                  />
                ) : (
                  rowChoices(at.row ?? '', input).map((c, i, all) => (
                    <Row
                      key={c.key}
                      testID={view.active === 'right' ? c.key : `preview-${c.key}`}
                      inert={view.active !== 'right'}
                      title={c.label}
                      selected={c.selected}
                      on={c.on}
                      disabled={c.disabled}
                      last={i === all.length - 1}
                      preferred={view.preferred === c.key}
                      onFocus={() => hold(c.key)}
                      onBlur={() => release(c.key)}
                      onPress={() => save(c.patch)}
                    />
                  ))
                )}
              </>
            )}
          </Panel>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/**
 * A raised panel of rows. Only the active one holds focusable rows, and Left
 * and Right never leave it for the platform to carry focus elsewhere; this
 * screen hears them instead.
 */
function Panel(p: {
  testID: string;
  active: boolean;
  dim?: boolean;
  style: object;
  children: React.ReactNode;
}) {
  const body = <ScrollView contentContainerStyle={styles.panelContent}>{p.children}</ScrollView>;
  return (
    <View testID={p.testID} style={[styles.panel, p.style, p.dim && styles.dim]}>
      {p.active ? (
        <TVFocusGuideView trapFocusLeft trapFocusRight style={styles.fill}>
          {body}
        </TVFocusGuideView>
      ) : (
        body
      )}
    </View>
  );
}

/** A section's rows: focusable while the panel is active, else drawn alone. */
function Rows(p: {
  rows: SettingRow[];
  active: boolean;
  preferred?: string;
  profile: Profile;
  input: RowsInput;
  model: AppModel;
  onFocus: (key: string) => void;
  onBlur: (key: string) => void;
  onPress: (row: SettingRow) => void;
}) {
  return (
    <>
      {p.rows.map((row, i) => {
        if (row.key === 'account-heading')
          return (
            <View key={row.key} style={styles.accountHeading}>
              <Avatar
                model={p.model}
                profile={p.profile}
                settings={p.input.settings}
                size={150}
                testID="account-avatar"
              />
              <Text style={styles.accountName}>{row.label}</Text>
            </View>
          );
        if (row.kind === 'heading')
          return (
            <View key={row.key}>
              <Heading text={row.label} />
              {row.key === 'home-rows' ? (
                <Text style={styles.note}>{`${CONTINUE_WATCHING} is always first.`}</Text>
              ) : null}
            </View>
          );
        return (
          <SettingsRow
            key={row.key}
            row={row}
            active={p.active}
            last={i === p.rows.length - 1}
            preferred={p.active && p.preferred === row.key}
            onFocus={p.onFocus}
            onBlur={p.onBlur}
            onPress={p.onPress}
          />
        );
      })}
    </>
  );
}

/** Rows are rebuilt on every draw, so they are the same when what they hold is; a member by what its face shows. */
const sameRow = (a: SettingRow, b: SettingRow) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) =>
    k === 'member'
      ? a.member?.id === b.member?.id &&
        a.member?.name === b.member?.name &&
        a.member?.color === b.member?.color
      : a[k as keyof SettingRow] === b[k as keyof SettingRow],
  );

const SettingsRow = memo(
  function SettingsRow(p: {
    row: SettingRow;
    active: boolean;
    last: boolean;
    preferred: boolean;
    onFocus: (key: string) => void;
    onBlur: (key: string) => void;
    onPress: (row: SettingRow) => void;
  }) {
    const {row} = p;
    return (
      <Row
        testID={p.active ? row.key : `preview-${row.key}`}
        inert={!p.active}
        title={row.label}
        detail={row.detail}
        on={row.on}
        value={row.value}
        swatch={row.color}
        more={row.kind === 'choices'}
        leading={
          row.member ? (
            <Face id={row.member.id} name={row.member.name} color={row.member.color} size={80} />
          ) : undefined
        }
        hint={row.kind === 'info' ? 'Scrolls' : undefined}
        last={p.last}
        preferred={p.preferred}
        onFocus={() => p.onFocus(row.key)}
        onBlur={() => p.onBlur(row.key)}
        onPress={() => (row.kind === 'info' ? undefined : p.onPress(row))}
      />
    );
  },
  (a, b) =>
    sameRow(a.row, b.row) &&
    a.active === b.active &&
    a.last === b.last &&
    a.preferred === b.preferred &&
    a.onFocus === b.onFocus &&
    a.onBlur === b.onBlur &&
    a.onPress === b.onPress,
);

const SectionItem = memo(function SectionItem(p: {
  section: Section;
  tint: string;
  last: boolean;
  preferred: boolean;
  onFocus: (section: Section) => void;
  onBlur: (section: Section) => void;
  onPress: (section: Section) => void;
}) {
  const s = p.section;
  return (
    <SectionRow
      testID={`section-${s}`}
      title={SECTIONS[s].title}
      icon={ICONS[s]}
      tint={p.tint}
      last={p.last}
      preferred={p.preferred}
      onFocus={() => p.onFocus(s)}
      onBlur={() => p.onBlur(s)}
      onPress={() => p.onPress(s)}
    />
  );
});

/** The profile's avatar: its Gravatar picture, else its monogram. */
function Avatar(p: {
  model: AppModel;
  profile: Profile;
  settings?: ProfileSettings;
  size: number;
  testID?: string;
}) {
  const {profile, settings} = p;
  // Drawn at 1920 wide, as sheet() does, and scaled to the window.
  const k = Dimensions.get('window').width / 1920;
  const show =
    settings && avatarControls(!!p.model.me?.gravatar, settings.kind, settings.useGravatar);
  const picture = show && !show.colors ? p.model.image(profile.avatarUrl) : undefined;
  return (
    <View testID={p.testID}>
      {picture ? (
        <Image
          source={picture}
          aria-label={profile.name}
          style={{width: p.size * k, height: p.size * k, borderRadius: (p.size * k) / 2}}
        />
      ) : (
        <Face
          id={profile.id}
          name={profile.name}
          color={settings?.color ?? profile.color}
          size={p.size}
        />
      )}
    </View>
  );
}

/** Settings › Section › Row, the last bold in the accent and the rest dim. */
function Crumbs(p: {names: string[]}) {
  return (
    <View testID="settings-crumbs" style={styles.header}>
      {p.names.map((name, i) => {
        const last = i === p.names.length - 1;
        return (
          <React.Fragment key={i}>
            <Text style={[styles.crumb, last && styles.crumbLast]}>{name}</Text>
            {last ? null : <Icon name="chevron-right" size={32} color={colors.dim} />}
          </React.Fragment>
        );
      })}
    </View>
  );
}

/** The open row's name over its choices: dim while previewed, in the accent behind a back chevron once open. */
function ChoicesHeading(p: {label: string; open: boolean}) {
  return (
    <View testID="choices-heading" style={styles.choicesHeading}>
      {p.open ? <Icon name="chevron-left" size={36} color={colors.accent} /> : null}
      <Text style={[styles.choicesLabel, p.open && styles.choicesOpen]}>{p.label}</Text>
    </View>
  );
}

/**
 * The monogram's colors as discs, four to a row, the current one ticked. The
 * grid is one stop for the remote: the D-pad moves a ring among the discs as
 * gridMove says, so Left from the first column leaves rather than the
 * platform carrying focus off, and Select saves the ringed disc.
 */
function ColorGrid(p: {
  choices: Choice[];
  active: boolean;
  onChoose: (c: Choice) => void;
  onOut: () => void;
}) {
  const [at, setAt] = useState(() =>
    Math.max(
      0,
      p.choices.findIndex((c) => c.selected),
    ),
  );
  const [focused, setFocused] = useState(false);
  useRemote((e) => {
    if (!p.active || !focused || e.eventKeyAction !== 0) return;
    const key = e.eventType;
    if (key !== 'up' && key !== 'down' && key !== 'left' && key !== 'right') return;
    const to = gridMove(at, key, p.choices.length);
    if (to === 'out') p.onOut();
    else setAt(to);
  });
  const discs = p.choices.map((c, i) => (
    <View
      key={c.key}
      testID={c.key}
      style={[
        styles.swatch,
        {backgroundColor: c.patch.color},
        p.active && focused && i === at && styles.swatchFocused,
      ]}>
      {c.selected ? <Icon name="check" size={48} color="#fff" /> : null}
    </View>
  ));
  const rows: React.ReactNode[] = [];
  for (let i = 0; i < discs.length; i += GRID_COLUMNS)
    rows.push(
      <View key={i} style={styles.swatchRow}>
        {discs.slice(i, i + GRID_COLUMNS)}
      </View>,
    );
  if (!p.active) return <View style={styles.swatches}>{rows}</View>;
  const ringed = p.choices[at];
  return (
    <TVFocusGuideView trapFocusUp trapFocusDown trapFocusLeft trapFocusRight>
      <Focusable
        testID="color-grid"
        label={ringed.selected ? `${ringed.label}, selected` : ringed.label}
        hint="Monogram color"
        preferred
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPress={() => p.onChoose(ringed)}
        style={styles.swatches}
        focusedStyle={styles.swatches}>
        {() => rows}
      </Focusable>
    </TVFocusGuideView>
  );
}

const styles = sheet({
  page: {flex: 1, backgroundColor: colors.ground, paddingHorizontal: gutter, paddingTop: 60},
  header: {flexDirection: 'row', alignItems: 'center', gap: 28, minHeight: 120},
  title: {color: colors.text, fontSize: 48, fontWeight: '700'},
  profileName: {color: colors.dim, fontSize: type.body},
  crumb: {color: colors.dim, fontSize: type.heading},
  crumbLast: {color: colors.accent, fontWeight: '700'},
  panels: {flex: 1, flexDirection: 'row', gap: 56, marginTop: 40, marginBottom: 60},
  panel: {backgroundColor: colors.raised, borderRadius: 22, overflow: 'hidden'},
  panelContent: {paddingVertical: 12},
  narrow: {width: 600},
  wide: {width: 960},
  fill: {flex: 1},
  dim: {opacity: 0.55},
  groupRule: {height: 2, backgroundColor: 'rgba(255,255,255,0.24)', marginHorizontal: 22},
  accountHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 28,
    paddingVertical: 20,
    paddingHorizontal: 28,
  },
  accountName: {color: colors.text, fontSize: type.heading, fontWeight: '600'},
  note: {color: colors.secondary, fontSize: type.small, marginBottom: 12, marginLeft: 28},
  choicesHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 28,
    paddingTop: 20,
    paddingBottom: 12,
  },
  choicesLabel: {color: colors.dim, fontSize: type.body},
  choicesOpen: {color: colors.accent, fontWeight: '600'},
  swatches: {gap: 26, paddingVertical: 20, paddingHorizontal: 28},
  swatchRow: {flexDirection: 'row', gap: 26},
  swatch: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchFocused: {borderWidth: 6, borderColor: colors.focus, transform: [{scale: 1.15}]},
  error: {color: colors.accent, fontSize: type.body, marginBottom: 24, marginLeft: 28},
});
