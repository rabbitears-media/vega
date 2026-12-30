// Add to playlist: the profile's own playlists and those shared for write that take the kind, or a new one.
import {needsEdition, editionLabel} from '@rabbit-ears/core/editions';
import React, {useEffect, useState} from 'react';
import {Text} from 'react-native';
import {
  addToPlaylist,
  createPlaylist,
  editablePlaylists,
  type Edition,
  type Playlist,
  type PlaylistKind,
} from '../../../app/detail';
import {count} from '@rabbit-ears/core/playlists';
import {Button, Field} from '../../focus';
import {useModel} from '../../model-context';
import {colors, type, sheet} from '../../theme';
import {Choices, type ChoiceRow} from './parts';

export interface AddTarget {
  kind: PlaylistKind;
  itemId?: string;
  collectionId?: string;
  /** The edition chosen on the page; none asks the server, which asks the adult when there are several. */
  editionId?: string;
  /** The title's editions, for that question. */
  editions?: Edition[];
}

export function AddToPlaylist(p: {target: AddTarget; onClose: () => void}) {
  const model = useModel();
  const [playlists, setPlaylists] = useState<Playlist[]>();
  const [error, setError] = useState<string>();
  const [naming, setNaming] = useState<string>();
  const [asking, setAsking] = useState<{playlist: Playlist; editions: Edition[]}>();
  const profile = model.profile!;

  // Keyed on who the profile is, not its object, which every /me read replaces.
  const {id, kind} = profile;
  useEffect(() => {
    editablePlaylists(model.api, {id, kind}, p.target.kind)
      .then(setPlaylists)
      .catch(() => setError('Couldn’t reach your server.'));
  }, [model, id, kind, p.target.kind]);

  const add = async (playlist: Playlist, editionId?: string) => {
    try {
      await addToPlaylist(model.api, profile.id, playlist.id, {
        itemId: p.target.itemId,
        collectionId: p.target.collectionId,
        editionId: editionId ?? p.target.editionId,
      });
      model.tell(`Added to ${playlist.name}.`);
      p.onClose();
    } catch (e) {
      if (needsEdition(e) && p.target.editions?.length)
        setAsking({playlist, editions: p.target.editions});
      else setError('Couldn’t add it there.');
    }
  };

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
          onPress={async () => {
            const name = naming.trim();
            if (!name) return;
            try {
              await add(await createPlaylist(model.api, profile.id, name, p.target.kind));
            } catch {
              setError('Couldn’t make the playlist.');
            }
          }}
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
