// Add to playlist: the profile's own playlists and those shared for write that take the kind, or a
// new one. Each add shows at once and is queued for the server.
import {editionLabel} from '@rabbit-ears/core/editions';
import {count, editable} from '@rabbit-ears/core/playlists';
import React, {useEffect, useRef, useState} from 'react';
import {Text} from 'react-native';
import {readEditions, type Edition} from '../../../app/detail';
import {
  PlaylistWrites,
  readPlaylists,
  type PlaylistKind,
  type PlaylistSummary,
} from '../../../app/lists';
import {Button, Field} from '../../focus';
import {useModel} from '../../model-context';
import {colors, type, sheet} from '../../theme';
import {Choices, type ChoiceRow} from './parts';

export interface AddTarget {
  kind: PlaylistKind;
  itemId?: string;
  collectionId?: string;
  /** The edition chosen on the page; none takes a title's only one, or asks which of several. */
  editionId?: string;
}

type Named = Pick<PlaylistSummary, 'id' | 'name'>;

export function AddToPlaylist(p: {target: AddTarget; onClose: () => void}) {
  const model = useModel();
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>();
  const [error, setError] = useState<string>();
  const [naming, setNaming] = useState<string>();
  const [asking, setAsking] = useState<{playlist: Named; editions: Edition[]}>();
  const {replica, queue} = model.session!;
  // Keyed on who the profile is, not its object, which every /me read replaces.
  const profileId = model.profile!.id;
  const profileKind = model.profile!.kind;
  useEffect(() => {
    readPlaylists(replica, profileId, p.target.kind)
      .then((all) => setPlaylists(all.filter((l) => editable({kind: profileKind}, l))))
      .catch((e) => model.fail('playlist.list', e));
  }, [model, replica, profileId, profileKind, p.target.kind]);

  // A press while an add or Create is under way does nothing.
  const busy = useRef(false);
  const once = async (run: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await run();
    } finally {
      busy.current = false;
    }
  };

  const put = async (playlist: Named, editionId = p.target.editionId) => {
    const {itemId, collectionId} = p.target;
    try {
      const writes = new PlaylistWrites(queue, replica, profileId);
      if (collectionId) await writes.add(playlist.id, {collectionId});
      else if (itemId) {
        // As the server takes a title's only edition and refuses one of several unnamed.
        let edition = editionId;
        if (!edition) {
          const editions = await replica.read((db) => readEditions(db, itemId));
          if (editions.length > 1) return setAsking({playlist, editions});
          edition = editions[0]?.id;
        }
        await writes.add(playlist.id, {itemId, editionId: edition});
      }
      model.tell(`Added to ${playlist.name}.`);
      p.onClose();
    } catch (e) {
      model.fail('playlist.add', e);
      setError('Couldn’t add it there.');
    }
  };
  const add = (playlist: Named, editionId?: string) => once(() => put(playlist, editionId));

  if (naming !== undefined)
    return (
      <Choices title="New playlist" rows={[]} onClose={() => setNaming(undefined)}>
        <Field
          autoFocus
          value={naming}
          onChangeText={setNaming}
          placeholder="Name"
          style={styles.input}
          maxLength={200}
        />
        <Button
          title="Create"
          onPress={() =>
            once(async () => {
              const name = naming.trim();
              if (!name) return;
              try {
                const id = await new PlaylistWrites(queue, replica, profileId).create(
                  name,
                  p.target.kind,
                );
                await put({id, name});
              } catch (e) {
                model.fail('playlist.create', e);
                setError('Couldn’t make the playlist.');
              }
            })
          }
        />
      </Choices>
    );
  if (asking)
    return (
      <Choices
        title="Which edition?"
        onClose={() => setAsking(undefined)}
        rows={asking.editions.map((e) => ({
          key: e.id,
          title: editionLabel(e),
          onPress: () => add(asking.playlist, e.id),
        }))}
      />
    );
  const rows: ChoiceRow[] = [
    {key: 'new', title: 'New playlist', onPress: () => setNaming('')},
    ...(playlists ?? []).map((pl) => ({
      key: pl.id,
      title: pl.name,
      detail: count(pl),
      onPress: () => add(pl),
    })),
  ];
  return (
    <Choices title="Add to playlist" rows={rows} onClose={p.onClose}>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </Choices>
  );
}

const styles = sheet({
  input: {
    width: 900,
    fontSize: type.heading,
    color: colors.text,
    backgroundColor: colors.raised,
    borderRadius: 12,
    borderWidth: 4,
    borderColor: 'transparent',
    paddingHorizontal: 24,
    paddingVertical: 16,
    marginBottom: 32,
  },
  error: {color: colors.error, fontSize: type.body, marginTop: 28},
});
