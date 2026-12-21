// A person: their name and the titles crediting them that the profile browses, by title.
import {itemLine} from '@rabbit-ears/core/format';
import React, {useEffect, useState} from 'react';
import {FlatList, Text, View} from 'react-native';
import {readPerson, type Item, type Person as PersonRow} from '../../../app/detail';
import {useModel} from '../../model-context';
import {useNav} from '../../nav';
import {usePlayKey} from '../../play-key';
import type {Params} from '../../routes';
import {sheet} from '../../theme';
import {Headshot, Message, Tile, layout as L} from './parts';

const COLUMNS = 6;

export function Person({params}: {params: Params}) {
  const model = useModel();
  const nav = useNav();
  const plays = usePlayKey();
  const [found, setFound] = useState<{person: PersonRow; items: Item[]} | null>();
  const replica = model.session?.replica;
  const profileId = model.profile?.id;
  useEffect(() => {
    if (!replica || !profileId) return;
    readPerson(replica, profileId, params.id)
      .then((r) => setFound(r ?? null))
      .catch((e) => {
        model.fail('person.load', e);
        setFound(null);
      });
  }, [model, replica, profileId, params.id]);
  if (found === undefined) return <Message text="Loading…" />;
  if (found === null) return <Message text="Not available" />;
  const {person, items} = found;
  return (
    <FlatList
      style={L.page}
      contentContainerStyle={L.content}
      numColumns={COLUMNS}
      initialNumToRender={12}
      windowSize={5}
      removeClippedSubviews
      maxToRenderPerBatch={8}
      updateCellsBatchingPeriod={50}
      data={items}
      keyExtractor={(i) => i.id}
      ListHeaderComponent={
        <View style={L.centered}>
          <Headshot id={person.id} name={person.name} path={person.headshotUrl} size={224} />
          <Text style={L.name}>{person.name}</Text>
          <Text style={L.facts}>{items.length === 1 ? '1 title' : `${items.length} titles`}</Text>
        </View>
      }
      renderItem={({item, index}) => (
        <View style={styles.cell}>
          <Tile
            item={item}
            preferred={index === 0}
            line={itemLine(item)}
            onPlayKey={plays.title(item.id)}
            onPress={() => nav.push({name: 'detail', params: {id: item.id}})}
          />
        </View>
      )}
    />
  );
}

const styles = sheet({cell: {marginBottom: 40}});
