// A person: their name and the titles crediting them that the profile browses, by title, each
// with its watch marks.
import {itemLine, plural} from '@rabbit-ears/core/format';
import React from 'react';
import {FlatList, Text, View} from 'react-native';
import {readPerson, type Item, type Person as PersonRow} from '../../../app/detail';
import {readTitles, type Title} from '../../../app/library';
import {withAncestors} from '../../../app/watch-changes';
import type {Replica} from '../../../sync/replica';
import {useSessionModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
import type {Params} from '../../routes';
import {sheet} from '../../theme';
import {useLive} from '../lists/use-live';
import {Headshot, Message, Tile, layout as L} from './parts';

const COLUMNS = 6;

interface Found {
  person: PersonRow;
  items: Item[];
  ids: Set<string>;
  /** Each title's watch marks, by id. */
  marks: Map<string, Title>;
}

const marksOf = async (replica: Replica, profileId: string, ids: string[]) =>
  new Map((await readTitles(replica, profileId, {ids})).map((t) => [t.id, t]));

async function load(replica: Replica, profileId: string, id: string): Promise<Found | null> {
  const found = await readPerson(replica, profileId, id);
  if (!found) return null;
  const ids = found.items.map((i) => i.id);
  return {...found, ids: new Set(ids), marks: await marksOf(replica, profileId, ids)};
}

/** found with the marks of its titles a watch change to ids reaches read again: an episode's reach its show. */
async function patch(replica: Replica, profileId: string, found: Found | null, ids: string[]) {
  if (!found) return found;
  const reached = (await withAncestors(replica, ids)).filter((id) => found.ids.has(id));
  if (!reached.length) return found;
  const marks = new Map(found.marks);
  for (const id of reached) marks.delete(id);
  (await marksOf(replica, profileId, reached)).forEach((t, id) => marks.set(id, t));
  return {...found, marks};
}

export function Person({params}: {params: Params}) {
  const model = useSessionModel();
  const nav = useNav();
  const plays = usePlayKey();
  const {value: found, loaded} = useLive(
    model,
    (replica, profileId) => load(replica, profileId, params.id),
    [],
    params.id,
    {watch: (v) => (v ? (id) => v.ids.has(id) : undefined), patch},
  );
  if (!loaded) return <Message text="Loading…" />;
  if (!found) return <Message text="Not available" />;
  const {person, items, marks} = found;
  return (
    <FlatList
      style={L.page}
      contentContainerStyle={L.content}
      numColumns={COLUMNS}
      // Rows, not tiles, with numColumns.
      initialNumToRender={3}
      windowSize={5}
      removeClippedSubviews
      maxToRenderPerBatch={2}
      updateCellsBatchingPeriod={50}
      data={items}
      keyExtractor={(i) => i.id}
      ListHeaderComponent={
        <View style={L.centered}>
          <Headshot id={person.id} name={person.name} path={person.headshotUrl} size={224} />
          <Text style={L.name}>{person.name}</Text>
          <Text style={L.facts}>{plural(items.length, 'title')}</Text>
        </View>
      }
      renderItem={({item, index}) => (
        <View style={styles.cell}>
          <Tile
            item={item}
            preferred={index === 0}
            line={marks.get(item.id)?.line ?? itemLine(item)}
            step={marks.get(item.id)?.step}
            progress={marks.get(item.id)?.progress}
            onPlayKey={plays.title(item.id)}
            onPress={() => nav.push({name: 'detail', params: {id: item.id}})}
          />
        </View>
      )}
    />
  );
}

const styles = sheet({cell: {marginBottom: 40}});
