import { useState } from 'react';
import { Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Button, IconButton } from '@/design-system/ui';
import { TemplateThumbnail } from '../template-art';
import type { TemplateLibrary } from './use-template-library';
import type { TemplateDraft } from './model';
import { useStyles } from './styles';

export function TemplateCoverField({ draft, library }: { draft: TemplateDraft; library: TemplateLibrary }) {
  const { busy: busyRef, saving, setError, setDraft, capture } = library;
  const [choosing, setChoosing] = useState(false);
  const styles = useStyles();
  const original = draft.original?.borrowed ? undefined : draft.original;
  const image: { localCover?: string; coverId?: string } | undefined = draft.cover === undefined ? original : { localCover: draft.cover?.uri };
  const visible = image && Boolean(image.localCover || (draft.destination !== 'PHONE' && image.coverId));

  function change(cover: TemplateDraft['cover']) {
    setDraft(current => current && { ...current, cover });
  }

  async function choose() {
    if (busyRef.current) return;
    const current = capture();
    busyRef.current = true;
    setChoosing(true);
    setError(undefined);
    try {
      const picker = await import('expo-image-picker');
      const result = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
      if (result.canceled || !current()) return;
      const { prepareTemplateCover } = await import('@/photo-uploads');
      const uri = await prepareTemplateCover(result.assets[0].uri);
      if (current()) change({ uri, key: randomUUID() });
    } catch {
      if (current()) setError('Couldn’t open this photo. Try a different image.');
    } finally {
      busyRef.current = false;
      setChoosing(false);
    }
  }

  return <View style={styles.previewMetadata}>
    <View style={styles.previewTop}>
      {visible && <TemplateThumbnail template={image} size={56} />}
      <Button label={visible ? 'Change cover' : 'Add cover photo'} variant="ghost" icon="image-outline"
        onPress={choose} disabled={saving || choosing} busy={choosing} />
      {visible && <IconButton label="Remove cover" icon="trash-outline" disabled={saving || choosing} onPress={() => change(null)} />}
    </View>
    {visible && (draft.destination === 'LINK' || draft.destination === 'LISTED') &&
      <Text style={styles.count}>Anyone who can open this template can see its cover.</Text>}
  </View>;
}
