// Movie, show, season or episode details, by the item's kind, as on Android TV:
// the poster and header with the controls beneath, then what the title is
// related to, its cast and its crew. Back pops the page.
import {PLAY_TOGETHER} from '@rabbit-ears/core/copy';
import {
  epCode,
  title as itemTitle,
  playTarget,
  inProgress,
  playFraction,
} from '@rabbit-ears/core/data';
import {editionLabel, preselect, resumes} from '@rabbit-ears/core/editions';
import {
  SEP,
  VERDICT,
  airDate,
  episodeSub,
  formatParts,
  join,
  left,
  mergeCrew,
  plural,
  runtime,
  seasonSub,
  subtitles,
} from '@rabbit-ears/core/format';
import {shuffled} from '@rabbit-ears/core/shuffle';
import {containerStep, countsOf} from '@rabbit-ears/core/watched';
import React, {useMemo, useRef, useState, type ReactNode} from 'react';
import {FlatList, ScrollView, Text, View} from 'react-native';
import {
  audioLabel,
  episodeTitle,
  fileSize,
  playlistKind,
  seasonTitle,
  videoLine,
  year,
  type DetailModel,
  type Item,
  type Media,
  type Verdict,
} from '../../../app/detail';
import {
  CHOICES,
  CHOICE_TITLE,
  audienceOf,
  moreMenu,
  title as entryTitle,
  type Entry,
  type Subject,
} from '../../../app/menu';
import {readOccasionShelves} from '../../../app/lists';
import {playRoute, stepOf, toggled, type PlayRequest} from '../../../app/watch';
import {snapshot} from '../../../player/capabilities';
import {vegaEnv} from '../../../player/w3c';
import {StarButton, WatchedButton} from '../../controls';
import {Button, Focusable, FocusRow, HeaderFocus, useHeaderScroll} from '../../focus';
import {useSessionModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
import type {Params} from '../../routes';
import {colors} from '../../theme';
import {TogetherActions, useTogetherDetails} from '../account/together';
import {Tile as CollectionTile, WatchDot} from '../library/Tile';
import {useLive} from '../lists/use-live';
import {AddToPlaylist, type AddTarget} from './AddToPlaylist';
import {
  Art,
  Bar,
  Choices,
  Circle,
  FormatLine,
  KeyValue,
  Message,
  RatingBadge,
  Shelf,
  Tile,
  layout as L,
  type ChoiceRow,
} from './parts';
import {useDetail, useMarks} from './use-detail';
import {useReady} from '../../ready';

export function Detail({params}: {params: Params}) {
  const model = useSessionModel();
  const base = model.base;
  const decodes = useMemo(() => base && (() => snapshot(vegaEnv(base))), [base]);
  const d = useDetail(model, params.id, decodes || undefined);
  useReady(d?.loaded && d.item && `detail ${d.item.id}`);
  if (!d?.loaded) return <Message text="Loading…" />;
  if (!d.item) return <Message text="Not available" />;
  switch (d.item.kind) {
    case 'show':
      return <ShowDetail d={d} item={d.item} />;
    case 'season':
      return <SeasonDetail d={d} item={d.item} />;
    default:
      return <PlayableDetail d={d} item={d.item} />;
  }
}

/** A season opened by its own route is a Detail of that season. */
export const Season = Detail;

type Overlay =
  | {kind: 'more'}
  | {kind: 'edition'}
  | {kind: 'audio'}
  | {kind: 'add'; target: AddTarget};

/** What each page does with the More menu, the pick of an edition and the Add to playlist list. */
function useOverlay() {
  const [overlay, setOverlay] = useState<Overlay>();
  return {overlay, open: setOverlay, close: () => setOverlay(undefined)};
}

function useOpen() {
  const nav = useNav();
  return {
    open: (item: {id: string; kind: Item['kind']}) =>
      nav.push({name: item.kind === 'season' ? 'season' : 'detail', params: {id: item.id}}),
    /** In place of this page, so Back returns to where it was opened from. */
    replace: (item: {id: string; kind: Item['kind']}) => {
      nav.pop();
      nav.push({name: item.kind === 'season' ? 'season' : 'detail', params: {id: item.id}});
    },
    person: (id: string) => nav.push({name: 'person', params: {id}}),
    collection: (id: string) => nav.push({name: 'collection', params: {id}}),
    play: (r: PlayRequest) => nav.push(playRoute(r)),
  };
}

function Header(p: {
  eyebrow?: {text: string; item: Item}[];
  title: string;
  rating?: string;
  facts: string;
  left?: string;
  format?: ReturnType<typeof formatParts>;
  /** Each line centered within its own width, as in the season's narrow column. */
  centered?: boolean;
}) {
  const go = useOpen();
  const c = p.centered;
  return (
    <View style={[L.titles, c && L.alignCenter]}>
      {p.eyebrow?.length ? (
        <View style={[L.eyebrow, c && L.justifyCenter]}>
          {p.eyebrow.map((e, i) => (
            <Focusable
              key={e.item.id}
              label={e.text}
              hint="Opens it"
              focusedStyle={L.linkLift}
              style={L.linkPad}
              onPress={() => go.open(e.item)}>
              {() => (
                <Text style={L.link}>
                  {i > 0 ? '· ' : ''}
                  {e.text}
                </Text>
              )}
            </Focusable>
          ))}
        </View>
      ) : null}
      <View style={[L.titleRow, c && L.justifyCenter]}>
        <Text numberOfLines={2} style={[L.title, c && L.textCenter]}>
          {p.title}
        </Text>
        {p.rating ? <RatingBadge text={p.rating} /> : null}
      </View>
      {p.facts || p.format?.length || p.left ? (
        <View style={[L.meta, c && L.alignCenter]}>
          {p.facts ? <Text style={[L.facts, c && L.textCenter]}>{p.facts}</Text> : null}
          {p.format?.length ? <FormatLine parts={p.format} /> : null}
          {p.left ? <Text style={[L.left, c && L.textCenter]}>{p.left}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/** The Audio, Subtitles, Video and File lines under a page's overview; File only where the page is not an episode's. */
function Specs(p: {media: Media; verdict?: Verdict; episode: boolean; before?: ReactNode}) {
  const {tracks, sizeBytes} = p.media;
  const audio = tracks.filter((t) => t.kind === 'audio');
  const main = audio.find((t) => t.isDefault) ?? audio[0];
  const subs = tracks.filter((t) => t.kind === 'subtitle');
  const video = videoLine(p.media);
  return (
    <View>
      {p.before}
      {main ? <KeyValue name="Audio">{audioLabel(main)}</KeyValue> : null}
      {subs.length ? <KeyValue name="Subtitles">{subtitles(subs)}</KeyValue> : null}
      {video ? (
        <KeyValue name="Video">
          {video}
          {p.verdict ? (
            <>
              {SEP}
              <Text style={{color: p.verdict === 'direct_play' ? colors.ok : colors.accent}}>
                {VERDICT[p.verdict]}
              </Text>
              {' on this device'}
            </>
          ) : null}
        </KeyValue>
      ) : null}
      {!p.episode && sizeBytes !== undefined ? (
        <KeyValue name="File">{fileSize(sizeBytes)}</KeyValue>
      ) : null}
    </View>
  );
}

const genres = (i: Item) => i.genres?.map((g) => g.name).join(', ');
const text = (i: Item) => itemTitle(i);

/** The show's rating, which a season and an episode take. */
const ratingOf = (i: Item, show?: Item) =>
  (i.kind === 'movie' ? i : show)?.metadata?.contentRating || undefined;

/** The More menu as rows: For is a heading with its choices beneath and the current one checked. */
function MoreList(p: {
  sections: Entry[][];
  onEntry: (e: Entry) => void;
  onChoice: (c: (typeof CHOICES)[number]) => void;
  onClose: () => void;
}) {
  const rows: ChoiceRow[] = p.sections.flatMap((section, s) =>
    section.flatMap((e, i): ChoiceRow[] =>
      e.kind === 'for'
        ? [
            {key: `${s}-${i}`, title: entryTitle(e), heading: true},
            ...CHOICES.map((c) => ({
              key: `for-${c}`,
              title: CHOICE_TITLE[c],
              selected: c === e.checked,
              indent: true,
              onPress: () => p.onChoice(c),
            })),
          ]
        : [{key: `${s}-${i}`, title: entryTitle(e), onPress: () => p.onEntry(e)}],
    ),
  );
  return <Choices title="More" rows={rows} onClose={p.onClose} />;
}

function Cast(p: {d: DetailModel; episode?: boolean}) {
  const go = useOpen();
  const cast = p.episode ? [] : p.d.credits.cast;
  const crew = mergeCrew(p.d.credits.crew);
  return (
    <>
      <Shelf
        title="Cast"
        data={cast}
        idOf={(c, i) => `${c.personId}-${i}`}
        render={(c) => (
          <Circle
            id={c.personId}
            name={c.name}
            detail={c.character}
            headshot={c.headshotUrl}
            onPress={() => go.person(c.personId)}
          />
        )}
      />
      <Shelf
        title="Crew"
        data={crew}
        idOf={(c) => c.personId}
        render={(c) => (
          <Circle
            id={c.personId}
            name={c.name}
            detail={c.job}
            headshot={c.headshotUrl}
            onPress={() => go.person(c.personId)}
          />
        )}
      />
    </>
  );
}

/** A movie or an episode: the things that play. */
function PlayableDetail({d, item}: {d: DetailModel; item: Item}) {
  const model = useSessionModel();
  const go = useOpen();
  const plays = usePlayKey();
  const together = useTogetherDetails(item.id);
  // In one, which plays the default edition and audio, for every member at once.
  const synced = !!together?.current;
  const scroll = useHeaderScroll();
  const marks = useMarks();
  const {overlay, open, close} = useOverlay();
  const [pickedEdition, pickEdition] = useState<string>();
  const [audioPick, pickAudio] = useState<string>();
  const episode = item.kind === 'episode';
  const state = d.states.get(item.id);
  const {editions} = d;
  const chosen =
    editions.find((e) => e.id === pickedEdition) ??
    (editions.length ? preselect(editions, state) : undefined);
  const resuming = !!state && resumes(editions, state, chosen?.id);
  const media = d.mediaOf(chosen?.id);
  const tracks = media.tracks;
  const audio = tracks.filter((t) => t.kind === 'audio');
  const minutes = item.metadata?.runtimeMinutes;
  const adult = model.profile?.kind === 'adult';
  const step = stepOf(state);
  // A movie's occasions in season, as on Apple TV.
  const occasions = useLive(
    model,
    (replica, profileId) =>
      item.kind === 'movie'
        ? readOccasionShelves(replica, profileId, item.id)
        : Promise.resolve(undefined),
    ['library'],
    item.id,
  ).value;

  // No position resumes from watch state, after the player asks about another device.
  const play = (positionMs?: number) =>
    go.play({
      id: item.id,
      positionMs,
      // Several editions name the chosen one; with none known, a resume names the position's own.
      editionId:
        editions.length > 1
          ? chosen?.id
          : editions.length
          ? undefined
          : resuming
          ? state?.editionId
          : undefined,
      audioTrackId: audioPick,
    });

  const holder = episode ? d.show : item;
  const sections = moreMenu({
    subject: item.kind as Subject,
    adult,
    inProgress: inProgress(state) && !synced,
    audience: holder?.audience,
    watchTogether: together?.canOpen,
  });
  const perform = (e: Entry) => {
    close();
    if (e.kind === 'startOver') play(0);
    else if (e.kind === 'watchTogether') together?.open();
    else if (e.kind === 'dismiss') marks.dismiss(item.id);
    else if (e.kind === 'goToShow' && d.show) go.open(d.show);
    else if (e.kind === 'goToSeason' && d.season) go.open(d.season);
    else if (e.kind === 'addToPlaylist')
      open({
        kind: 'add',
        target: {
          kind: playlistKind(item.kind),
          itemId: item.id,
          editionId: editions.length > 1 ? chosen?.id : undefined,
        },
      });
  };

  if (overlay?.kind === 'more')
    return (
      <MoreList
        sections={sections}
        onEntry={perform}
        onChoice={(c) => {
          close();
          if (holder) marks.audience(holder.id, audienceOf(c));
        }}
        onClose={close}
      />
    );
  if (overlay?.kind === 'edition')
    return (
      <Choices
        title="Edition"
        onClose={close}
        rows={editions.map((e) => ({
          key: e.id,
          title: editionLabel(e),
          selected: e.id === chosen?.id,
          onPress: () => {
            pickEdition(e.id);
            pickAudio(undefined);
            close();
          },
        }))}
      />
    );
  if (overlay?.kind === 'audio')
    return (
      <Choices
        title="Audio"
        onClose={close}
        rows={audio.map((t) => ({
          key: t.id,
          title: audioLabel(t),
          selected: t.id === (audioPick ?? (audio.find((a) => a.isDefault) ?? audio[0])?.id),
          onPress: () => {
            pickAudio(t.id);
            close();
          },
        }))}
      />
    );
  if (overlay?.kind === 'add') return <AddToPlaylist target={overlay.target} onClose={close} />;

  const guests = episode
    ? d.credits.cast
        .slice(0, 3)
        .map((c) => c.name)
        .join(', ')
    : '';
  const fraction = playFraction(item, d.states);
  const heading = episode
    ? {
        eyebrow: [
          ...(d.show ? [{text: text(d.show), item: d.show}] : []),
          ...(d.season ? [{text: seasonTitle(d.season), item: d.season}] : []),
        ],
        title: [item.episodeNumber ? `${item.episodeNumber}.` : undefined, text(item)]
          .filter(Boolean)
          .join(' '),
        facts: join(runtime(minutes), airDate(item.metadata?.releaseDate)),
      }
    : {
        eyebrow: [],
        title: `${text(item)}${year(item) ? ` (${year(item)})` : ''}`,
        facts: join(runtime(minutes), genres(item)),
      };
  return (
    <ScrollView ref={scroll.ref} style={L.page} contentContainerStyle={L.content}>
      <HeaderFocus.Provider value={scroll.toTop}>
        <View style={L.head}>
          <View style={L.art}>
            <Art
              path={episode ? item.backdropUrl ?? item.posterUrl : item.posterUrl}
              label={text(item)}
              style={episode ? L.still : L.poster}
            />
            {resuming ? <Bar value={fraction} /> : null}
          </View>
          <View style={episode ? L.infoEpisode : L.info}>
            <Header
              {...heading}
              rating={ratingOf(item, d.show)}
              left={resuming && minutes && state ? left(minutes, state.positionMs) : undefined}
              format={formatParts(tracks)}
            />
            <TogetherActions together={together}>
              <FocusRow style={L.controls}>
                <Button
                  preferred
                  primary
                  icon="play-filled"
                  title={synced ? PLAY_TOGETHER : resuming ? 'Resume' : 'Play'}
                  onPress={() => (synced ? together?.playTogether() : play())}
                />
                <WatchedButton
                  step={step}
                  onPress={() => marks.watched([item.id], toggled(step))}
                />
                <StarButton on={d.favorite} onPress={() => marks.favorite(item.id, !d.favorite)} />
                {sections.length ? (
                  <Button
                    iconOnly
                    round
                    icon="ellipsis"
                    title="More"
                    onPress={() => open({kind: 'more'})}
                  />
                ) : null}
                {editions.length > 1 && !synced ? (
                  <Button
                    title={`Edition: ${chosen?.name ?? ''}`}
                    onPress={() => open({kind: 'edition'})}
                  />
                ) : null}
                {audio.length > 1 && !synced ? (
                  <Button title="Audio" onPress={() => open({kind: 'audio'})} />
                ) : null}
              </FocusRow>
            </TogetherActions>
            {item.metadata?.overview ? (
              <Text numberOfLines={3} style={L.overview}>
                {item.metadata.overview}
              </Text>
            ) : null}
            <Specs
              media={media}
              verdict={d.verdict}
              episode={episode}
              before={guests ? <KeyValue name="Guest stars">{guests}</KeyValue> : null}
            />
          </View>
        </View>
      </HeaderFocus.Provider>
      {!episode
        ? (d.related?.collections ?? []).map((r) => (
            <Shelf
              key={r.collection.id}
              title={r.collection.name}
              data={r.items}
              idOf={(i) => i.id}
              render={(i) => (
                <Tile
                  item={i}
                  line={join(runtime(i.metadata?.runtimeMinutes), year(i))}
                  onPlayKey={plays.title(i.id)}
                  onPress={() => go.open(i)}
                />
              )}
            />
          ))
        : null}
      {(occasions ?? []).map((o) => (
        <Shelf
          key={o.id}
          title={o.name}
          data={o.titles}
          idOf={(t) => t.id}
          render={(t) => (
            <CollectionTile
              title={t.title}
              line={t.line}
              art={t.posterUrl}
              step={t.step}
              progress={t.progress}
              onPlayKey={plays.title(t.id)}
              onPress={() => go.open({id: t.id, kind: t.kind as Item['kind']})}
            />
          )}
        />
      ))}
      <Cast d={d} episode={episode} />
      <Shelf
        title="Collections"
        data={d.collections}
        idOf={(c) => c.id}
        render={(c) => (
          <CollectionTile
            title={c.name}
            line={plural(c.movieCount, 'movie')}
            art={c.posterUrl}
            onPlayKey={plays.collection(c.id)}
            onPress={() => go.collection(c.id)}
          />
        )}
      />
      <Neighbors d={d} />
    </ScrollView>
  );
}

/** Next, then Previous, side by side, each only when there is one, each opening in place of this page. */
function Neighbors({d}: {d: DetailModel}) {
  const go = useOpen();
  const plays = usePlayKey();
  const episode = d.item?.kind === 'episode';
  const sides = [
    d.related?.next && {heading: `Next ${episode ? 'episode' : 'film'}`, item: d.related.next},
    d.related?.previous && {
      heading: `Previous ${episode ? 'episode' : 'film'}`,
      item: d.related.previous,
    },
  ].filter((x): x is {heading: string; item: Item} => !!x);
  return (
    <FocusRow style={L.row}>
      {sides.map((s) => (
        <View key={s.heading} style={L.side}>
          <Shelf
            title={s.heading}
            data={[s.item]}
            idOf={(i) => i.id}
            render={(i) => (
              <Tile
                wide
                item={i}
                caption={`${
                  i.kind === 'episode' && i.episodeNumber ? `${i.episodeNumber}. ` : ''
                }${text(i)}`}
                line={
                  i.kind === 'episode'
                    ? episodeSub(i)
                    : join(runtime(i.metadata?.runtimeMinutes), year(i))
                }
                onPlayKey={plays.title(i.id)}
                onPress={() => go.replace(i)}
              />
            )}
          />
        </View>
      ))}
    </FocusRow>
  );
}

/**
 * A show's or season's controls: Play or Resume with the episode it plays, Shuffle, Watched, Favorite
 * and More. `stacked` gives Play a row of its own, as in a narrow column, with its episode beneath.
 */
function ContainerControls(p: {
  d: DetailModel;
  item: Item;
  preferred?: boolean;
  stacked?: boolean;
  onMore: () => void;
  moreShown: boolean;
}) {
  const go = useOpen();
  const marks = useMarks();
  const {d, item} = p;
  const target = playTarget(d.episodes, d.states);
  const step = containerStep(countsOf(d.episodes, d.states));
  const play = target ? (
    <Button
      preferred={p.preferred}
      primary
      icon="play-filled"
      title={target.resume ? 'Resume' : 'Play'}
      onPress={() => go.play({id: target.episode.id})}
    />
  ) : null;
  const span = target ? (
    <Text numberOfLines={1} style={[L.span, p.stacked && L.spanStacked]}>
      {join(epCode(target.episode), episodeTitle(target.episode))}
    </Text>
  ) : null;
  const rest = (
    <>
      {d.episodes.some((e) => !e.unavailable) ? (
        <Button
          iconOnly
          icon="shuffle"
          title="Shuffle"
          onPress={() => {
            const run = shuffled(d.episodes.filter((e) => !e.unavailable));
            go.play({id: run[0].id, positionMs: 0, run: run.map((e) => e.id)});
          }}
        />
      ) : null}
      <WatchedButton step={step} onPress={() => marks.watched([item.id], toggled(step))} />
      <StarButton on={d.favorite} onPress={() => marks.favorite(item.id, !d.favorite)} />
      {p.moreShown ? (
        <Button iconOnly round icon="ellipsis" title="More" onPress={p.onMore} />
      ) : null}
    </>
  );
  if (p.stacked)
    return (
      <FocusRow style={L.stackedRows}>
        {play ? <View style={L.stackedRow}>{play}</View> : null}
        <View style={L.stackedRow}>{rest}</View>
        {span}
      </FocusRow>
    );
  return (
    <FocusRow style={L.controls}>
      {play}
      {span}
      {rest}
    </FocusRow>
  );
}

/** The time left in the episode Play resumes, as `23m left in S1 E2`. */
function resumeLeft(d: DetailModel): string | undefined {
  const target = playTarget(d.episodes, d.states);
  const state = target && d.states.get(target.episode.id);
  const minutes = target?.episode.metadata?.runtimeMinutes;
  return target?.resume && state && minutes
    ? `${left(minutes, state.positionMs)} in ${epCode(target.episode)}`
    : undefined;
}

function useContainerMore(d: DetailModel, item: Item, subject: Subject) {
  const model = useSessionModel();
  const go = useOpen();
  const marks = useMarks();
  const {overlay, open, close} = useOverlay();
  const sections = moreMenu({
    subject,
    adult: model.profile?.kind === 'adult',
    audience: (subject === 'show' ? item : d.show)?.audience,
  });
  const perform = (e: Entry) => {
    close();
    if (e.kind === 'goToShow' && d.show) go.open(d.show);
    else if (e.kind === 'addToPlaylist')
      open({kind: 'add', target: {kind: playlistKind(item.kind), itemId: item.id}});
  };
  const screen =
    overlay?.kind === 'more' ? (
      <MoreList
        sections={sections}
        onEntry={perform}
        onChoice={(c) => {
          close();
          const holder = subject === 'show' ? item : d.show;
          if (holder) marks.audience(holder.id, audienceOf(c));
        }}
        onClose={close}
      />
    ) : overlay?.kind === 'add' ? (
      <AddToPlaylist target={overlay.target} onClose={close} />
    ) : undefined;
  return {screen, sections, more: () => open({kind: 'more'})};
}

/** A show: its seasons, a Resume for the right episode, and the cast. */
function ShowDetail({d, item}: {d: DetailModel; item: Item}) {
  const go = useOpen();
  const plays = usePlayKey();
  const more = useContainerMore(d, item, 'show');
  const bySeason = useMemo(() => {
    const out = new Map<string, Item[]>();
    for (const e of d.episodes) {
      const season = out.get(e.parentId!) ?? [];
      season.push(e);
      out.set(e.parentId!, season);
    }
    return out;
  }, [d.episodes]);
  if (more.screen) return more.screen;
  const seasons = d.children.filter((s) => s.kind === 'season');
  const regular = seasons.filter((s) => s.seasonNumber !== 0).length;
  const typical = item.metadata?.runtimeMinutes;
  return (
    <ScrollView style={L.page} contentContainerStyle={L.content}>
      <View style={L.head}>
        <Art path={item.posterUrl} label={text(item)} style={L.posterShow} />
        <View style={L.info}>
          <Header
            title={`${text(item)}${year(item) ? ` (${year(item)})` : ''}`}
            rating={ratingOf(item)}
            facts={join(runtime(typical), regular > 0 && plural(regular, 'season'), genres(item))}
            left={resumeLeft(d)}
          />
          <ContainerControls
            d={d}
            item={item}
            preferred
            onMore={more.more}
            moreShown={more.sections.length > 0}
          />
          {item.metadata?.overview ? (
            <Text numberOfLines={3} style={L.overview}>
              {item.metadata.overview}
            </Text>
          ) : null}
          <Shelf
            nested
            title="Seasons"
            data={seasons}
            idOf={(s) => s.id}
            render={(s) => {
              const eps = bySeason.get(s.id) ?? [];
              return (
                <Tile
                  item={s}
                  caption={seasonTitle(s)}
                  line={seasonSub(s, eps.length, typical, eps[0])}
                  step={containerStep(countsOf(eps, d.states))}
                  onPlayKey={plays.title(s.id)}
                  onPress={() => go.open(s)}
                />
              );
            }}
          />
        </View>
      </View>
      <Cast d={d} />
    </ScrollView>
  );
}

/** A season: the poster and actions on the left, its episodes down the right. */
function SeasonDetail({d, item}: {d: DetailModel; item: Item}) {
  const go = useOpen();
  const plays = usePlayKey();
  const target = playTarget(d.episodes, d.states)?.episode.id;
  // Focus lands on the target as first drawn, as Apple's default focus: one that moves later
  // moves no focus. More covers the rows; drawn again as it closes, they take the target then.
  const focusAt = useRef(target);
  const more = useContainerMore(d, item, 'season');
  if (more.screen) {
    focusAt.current = target;
    return more.screen;
  }
  const first = d.episodes[0];
  const minutes =
    item.metadata?.runtimeMinutes ??
    d.show?.metadata?.runtimeMinutes ??
    first?.metadata?.runtimeMinutes;
  const yr = year(item) ?? (first && year(first));
  return (
    <View style={[L.page, L.head, L.seasonPage]}>
      <ScrollView style={L.seasonLeft} contentContainerStyle={L.seasonLeftContent}>
        <Art path={item.posterUrl} label={text(item)} style={L.posterSmall} />
        <Header
          centered
          eyebrow={d.show ? [{text: text(d.show), item: d.show}] : []}
          title={`${seasonTitle(item)}${yr ? ` (${yr})` : ''}`}
          rating={ratingOf(item, d.show)}
          facts={join(
            runtime(minutes),
            d.episodes.length > 0 && plural(d.episodes.length, 'episode'),
          )}
        />
        <ContainerControls
          stacked
          d={d}
          item={item}
          onMore={more.more}
          moreShown={more.sections.length > 0}
        />
        {item.metadata?.overview ? (
          <Text numberOfLines={3} style={L.overview}>
            {item.metadata.overview}
          </Text>
        ) : null}
      </ScrollView>
      <FlatList
        style={L.episodes}
        contentContainerStyle={L.episodesContent}
        data={d.episodes}
        keyExtractor={(e) => e.id}
        // The row Play focuses mounts with the first, however far down it is.
        initialNumToRender={Math.max(8, d.episodes.findIndex((e) => e.id === target) + 1)}
        windowSize={5}
        removeClippedSubviews
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
        renderItem={({item: e}) => (
          <EpisodeRow
            d={d}
            item={e}
            preferred={e.id === focusAt.current}
            current={e.id === target}
            onPlayKey={plays.title(e.id)}
            onPress={() => go.open(e)}
          />
        )}
      />
    </View>
  );
}

function EpisodeRow(p: {
  d: DetailModel;
  item: Item;
  preferred: boolean;
  current: boolean;
  onPlayKey: () => void;
  onPress: () => void;
}) {
  const {item, d} = p;
  const state = d.states.get(item.id);
  const minutes = item.metadata?.runtimeMinutes;
  return (
    <Focusable
      preferred={p.preferred}
      label={`${item.episodeNumber ?? 0}. ${text(item)}`}
      hint="Opens it"
      focusedStyle={L.episodeOn}
      style={[L.episodeRow, p.current && L.episodeCurrent]}
      onPlayKey={p.onPlayKey}
      onPress={p.onPress}>
      {(focused) => (
        <>
          <View>
            <Art path={item.backdropUrl ?? item.posterUrl} style={L.rowStill} />
            <WatchDot step={stepOf(state)} />
            <Bar value={playFraction(item, d.states)} />
          </View>
          <View style={L.episodeText}>
            <Text numberOfLines={1} style={[L.episodeTitle, focused && L.episodeTextOn]}>
              {`${item.episodeNumber ?? 0}. ${text(item)}`}
            </Text>
            <Text numberOfLines={1} style={[L.episodeLine, focused && L.episodeLineOn]}>
              {join(
                episodeSub(item),
                state && minutes && inProgress(state) && left(minutes, state.positionMs),
              )}
            </Text>
            {item.metadata?.overview ? (
              <Text numberOfLines={1} style={[L.episodeLine, focused && L.episodeLineOn]}>
                {item.metadata.overview}
              </Text>
            ) : null}
          </View>
        </>
      )}
    </Focusable>
  );
}
