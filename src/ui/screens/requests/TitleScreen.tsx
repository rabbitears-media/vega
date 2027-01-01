// A title's page in Requests: what it is, its state, and Request: one button for a movie, with a
// checklist of its collection's movies when it has one, and a checklist of the seasons not yet in
// the library or requested for a show.
import {airDate, join, plural, runtime} from '@rabbit-ears/core/format';
import React, {useEffect, useMemo, type ReactNode} from 'react';
import {ScrollView, Text, View} from 'react-native';
import {TITLE_KINDS, known} from '../../../app/known';
import {STATUS_LABEL, TitleModel, stateOf} from '../../../app/requests';
import {Button, Focusable, FocusRow, HeaderFocus, useHeaderScroll} from '../../focus';
import {useStaticModel} from '../../model-context';
import {useNav} from '../../nav';
import {colors, gutter, sheet, type} from '../../theme';
import {Art, layout} from '../detail/parts';
import {Box} from '../library/Menu';
import {Offline, State, Stat, optionsOf, useFollow, useStore} from './parts';
import type {Params} from '../../routes';

export function RequestTitleScreen({params}: {params: Params}) {
  const kind = known(TITLE_KINDS, params.kind);
  const tmdbId = Number(params.id);
  if (!kind || !Number.isInteger(tmdbId)) return <Text style={styles.message}>Not found</Text>;
  return <Page kind={kind} tmdbId={tmdbId} />;
}

function Page(p: {kind: 'movie' | 'show'; tmdbId: number}) {
  const app = useStaticModel();
  const nav = useNav();
  const scroll = useHeaderScroll();
  const replica = app.session?.replica;
  const profileId = app.profile?.id;
  const model = useMemo(
    () => new TitleModel(optionsOf(app), p.kind, p.tmdbId),
    // Keyed on who the profile is, not its object, which every /me read replaces.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [app, replica, profileId, p.kind, p.tmdbId],
  );
  useStore(model);
  useEffect(() => {
    model.load();
  }, [model]);
  useFollow(app, () => model.load());
  const d = model.d;
  if (!d)
    return model.error || model.offline ? (
      <View style={styles.message}>
        {model.offline ? <Offline onRetry={() => model.load()} /> : null}
        {model.error && !model.offline ? <Text style={styles.text}>{model.error}</Text> : null}
      </View>
    ) : (
      <Text style={styles.message}>Loading…</Text>
    );
  const movie = p.kind === 'movie';
  const year = d.releaseDate?.slice(0, 4);
  const lead = model.lead;
  const busy = model.sending || model.offline;
  return (
    <ScrollView ref={scroll.ref} style={layout.page} contentContainerStyle={layout.content}>
      <HeaderFocus.Provider value={scroll.toTop}>
        <View style={layout.head}>
          <Art path={d.posterUrl} label={d.title} style={layout.posterSmall} />
          <View style={layout.info}>
            <View style={layout.titles}>
              <Text numberOfLines={2} style={layout.title}>
                {year ? `${d.title} (${year})` : d.title}
              </Text>
              <Text style={layout.facts}>
                {join(
                  runtime(d.runtimeMinutes),
                  !movie && d.seasons.length > 0 && plural(d.seasons.length, 'season'),
                  d.genres.join(', '),
                  movie && !!d.releaseDate && `Released ${airDate(d.releaseDate)}`,
                )}
              </Text>
            </View>
            {lead === 'library' ? (
              <FocusRow style={layout.controls}>
                <Button
                  preferred
                  icon="check"
                  title="Available"
                  hint="Opens it in the library"
                  onPress={() => nav.push({name: 'detail', params: {id: d.itemId!}})}
                />
              </FocusRow>
            ) : lead === 'ask' ? (
              <FocusRow style={layout.controls}>
                <Button
                  preferred
                  primary
                  title="Request"
                  disabled={busy}
                  onPress={() => model.send()}
                />
              </FocusRow>
            ) : lead ? (
              <State status={lead} />
            ) : null}
            {model.offline ? <Offline /> : null}
            {movie && model.sendError && !model.offline ? (
              <Text style={styles.error}>{model.sendError}</Text>
            ) : null}
            {d.reason ? (
              <View style={styles.reason}>
                <Text style={styles.reasonLabel}>Reason</Text>
                <Text style={styles.reasonText}>{d.reason}</Text>
              </View>
            ) : null}
            {d.overview ? <Text style={layout.overview}>{d.overview}</Text> : null}
          </View>
        </View>
      </HeaderFocus.Provider>
      {d.collection ? (
        <Section
          title={d.collection.name}
          select={{
            open: model.openParts.length,
            picked: model.freshParts.length,
            set: (all) => model.selectParts(all),
          }}>
          {model.parts.map((part) => (
            <Check
              key={part.tmdbId}
              title={part.title}
              sub={part.releaseDate?.slice(0, 4)}
              tag={part.tmdbId === p.tmdbId ? 'This movie' : undefined}
              state={part.itemId ? 'available' : model.holds(part) ? stateOf(part) : undefined}
              checked={model.holds(part) || model.pickedParts.has(part.tmdbId)}
              locked={model.holds(part)}
              onPress={() => model.togglePart(part.tmdbId)}
            />
          ))}
          <FocusRow style={styles.ask}>
            <Button
              primary
              title="Request"
              label="Request the picked movies"
              disabled={model.sendingParts || model.offline || !model.freshParts.length}
              onPress={() => model.sendParts()}
            />
            <Text style={styles.text}>
              {model.freshParts.length
                ? `${plural(model.freshParts.length, 'movie')} selected`
                : 'Nothing selected'}
            </Text>
          </FocusRow>
          {model.partsError && !model.offline ? (
            <Text style={styles.error}>{model.partsError}</Text>
          ) : null}
        </Section>
      ) : null}
      {!movie ? (
        <Section
          title="Seasons"
          select={
            model.closed
              ? undefined
              : {
                  open: model.openSeasons.length,
                  picked: model.fresh.length,
                  set: (all) => model.selectSeasons(all),
                }
          }>
          {d.seasons.map((s) => {
            const held = s.available || s.requested;
            return (
              <Check
                key={s.number}
                title={s.name || `Season ${s.number}`}
                sub={join(plural(s.episodes, 'episode'), s.airDate?.slice(0, 4))}
                state={
                  s.available ? 'available' : s.requested ? model.status ?? 'pending' : undefined
                }
                checked={held || model.picked.has(s.number)}
                locked={held || model.closed}
                onPress={() => model.toggle(s.number)}
              />
            );
          })}
          {model.closed ? null : (
            <FocusRow style={styles.ask}>
              <Button
                primary
                title="Request"
                label="Request the picked seasons"
                disabled={busy || !model.fresh.length}
                onPress={() => model.send()}
              />
              <Text style={styles.text}>
                {model.fresh.length
                  ? `${plural(model.fresh.length, 'season')} selected`
                  : 'Nothing new to request'}
              </Text>
            </FocusRow>
          )}
          {model.sendError && !model.offline ? (
            <Text style={styles.error}>{model.sendError}</Text>
          ) : null}
        </Section>
      ) : null}
    </ScrollView>
  );
}

/** A checklist under its heading, with Select All and None when some row is open. */
function Section(p: {
  title: string;
  select?: {open: number; picked: number; set: (all: boolean) => void};
  children: ReactNode;
}) {
  const s = p.select;
  return (
    <View style={styles.section} accessible={false}>
      <FocusRow style={styles.sectionHead}>
        <Text style={styles.heading}>{p.title}</Text>
        {s ? (
          <>
            <Text style={styles.text}>Select</Text>
            <Button
              title="All"
              label="Select all"
              disabled={s.picked === s.open}
              onPress={() => s.set(true)}
            />
            <Button
              title="None"
              label="Select none"
              disabled={!s.picked}
              onPress={() => s.set(false)}
            />
          </>
        ) : null}
      </FocusRow>
      {p.children}
    </View>
  );
}

/** A row of a checklist: a box, what it is, and its state. A locked row is read, not changed. */
function Check(p: {
  title: string;
  sub?: string;
  tag?: string;
  state?: Parameters<typeof Stat>[0]['status'];
  checked: boolean;
  locked: boolean;
  onPress: () => void;
}) {
  const state = p.state && STATUS_LABEL[p.state];
  return (
    <Focusable
      label={[p.title, p.sub, state, p.checked ? 'selected' : 'not selected']
        .filter(Boolean)
        .join(', ')}
      hint={p.locked ? 'Already asked for' : 'Picks it'}
      style={[styles.check, p.locked && styles.locked]}
      focusedStyle={styles.checkLit}
      onPress={p.locked ? undefined : p.onPress}>
      {(lit) => (
        <>
          <Box on={p.checked} />
          <View style={styles.checkText}>
            <View style={styles.checkLine}>
              <Text style={[styles.checkTitle, lit && styles.onLight]}>{p.title}</Text>
              {p.tag ? <Text style={[styles.tag, lit && styles.onLight]}>{p.tag}</Text> : null}
            </View>
            {p.sub ? <Text style={[styles.sub, lit && styles.subLit]}>{p.sub}</Text> : null}
          </View>
          {p.state ? <Stat status={p.state} /> : null}
        </>
      )}
    </Focusable>
  );
}

const styles = sheet({
  message: {color: colors.secondary, fontSize: type.heading, margin: gutter},
  text: {color: colors.dim, fontSize: type.body},
  error: {color: colors.error, fontSize: type.body},
  reason: {gap: 4, padding: 20, borderRadius: 16, backgroundColor: colors.raised, maxWidth: 1000},
  reasonLabel: {color: colors.dim, fontSize: type.small, fontWeight: '600'},
  reasonText: {color: colors.secondary, fontSize: type.body},
  section: {marginTop: 48, maxWidth: 1100, gap: 8},
  sectionHead: {flexDirection: 'row', alignItems: 'center', gap: 24, marginBottom: 12},
  heading: {color: colors.text, fontSize: 32, fontWeight: '500', flex: 1},
  ask: {flexDirection: 'row', alignItems: 'center', gap: 24, marginTop: 16},
  check: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 24,
    minHeight: 96,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  checkLit: {backgroundColor: colors.focus, transform: [{scale: 1.02}]},
  locked: {backgroundColor: 'rgba(255,255,255,0.04)'},
  checkText: {flex: 1},
  checkLine: {flexDirection: 'row', alignItems: 'center', gap: 16},
  checkTitle: {color: colors.text, fontSize: 30, fontWeight: '600', flexShrink: 1},
  tag: {
    color: colors.secondary,
    fontSize: 22,
    fontWeight: '600',
    backgroundColor: colors.tonal,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 2,
  },
  sub: {color: colors.dim, fontSize: 24},
  subLit: {color: colors.onLight},
  onLight: {color: colors.ground},
});
