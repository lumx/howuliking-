import { useEffect, useRef, useState } from 'react';
import { Alert, Image, ScrollView, Share, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ResponseError } from '@howuliking/api-client';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Header, Screen, TextField } from '@/components/ui';
import { Dialog, DialogPrompt } from '@/components/dialog';
import { api, newIdempotencyKey, type Question } from '@/api';
import { QuestionEditor } from '@/components/question-editor';
import { RecipientPicker } from '@/components/recipient-picker';
import { themedStyles, spacing, typography } from '@/theme';
import { useData, useSession } from '@/state';
import { draftPhotoPrefix, restoreDraftPhoto, roundDraftKey } from '@/round-draft';

const starters: Question[] = ['Overall vibe', 'Style points', 'Commitment to the bit'].map((prompt, position) => ({
  id: `default-${position}`, prompt, position,
}));
type Step = 'moment' | 'questions' | 'send';
type Draft = {
  title: string;
  photoName?: string;
  photoUploadKey?: string;
  assetId?: string;
  questions: Question[];
  friendIds: string[];
  groupIds: string[];
  step: Step;
  idempotencyKey: string;
};

function blankDraft(): Draft {
  return {
    title: '', questions: starters, friendIds: [], groupIds: [], step: 'moment',
    idempotencyKey: newIdempotencyKey(),
  };
}

export default function NewRound() {
  const { user } = useSession();
  return <RoundDraft key={user?.id} accountId={user?.id} />;
}

function RoundDraft({ accountId }: { accountId?: string }) {
  const styles = useStyles();
  const { templateId } = useLocalSearchParams<{ templateId?: string }>();
  const { createRound, templates, refresh } = useData();
  const { sessionId } = useSession();
  const key = accountId ? roundDraftKey(accountId) : undefined;
  const [draft, setDraft] = useState<Draft>();
  const [publishing, setPublishing] = useState(false);
  const [dialog, setDialog] = useState<'choose' | 'save'>();
  const preset = useRef<string>(undefined);
  const finished = useRef(false);

  useEffect(() => {
    if (!key || !accountId) return;
    let active = true;
    void AsyncStorage.getItem(key).then(async (value) => {
      if (!active) return;
      const saved = value ? JSON.parse(value) as Draft : blankDraft();
      await restoreDraftPhoto(accountId, saved.photoName).catch(() => {});
      if (active) setDraft(saved);
    }).catch(() => { if (active) setDraft(blankDraft()); });
    return () => { active = false; };
  }, [accountId, key]);

  useEffect(() => {
    if (!key || !draft || publishing || finished.current) return;
    void AsyncStorage.setItem(key, JSON.stringify(draft)).catch(() => {});
  }, [draft, key, publishing]);

  useEffect(() => {
    const template = templates.find((item) => item.id === templateId);
    if (!template || !draft || preset.current === template.id) return;
    preset.current = template.id;
    setDraft({ ...draft, questions: template.questions });
  }, [draft, templateId, templates]);

  function update(change: Partial<Draft>) {
    setDraft((current) => current ? { ...current, ...change } : current);
  }

  if (!draft || !key || !accountId) {
    return <Screen><Header title="New round" /><Text style={styles.note}>Loading draft…</Text></Screen>;
  }

  const { title, photoName, questions, friendIds, groupIds, step } = draft;
  const prefix = draftPhotoPrefix(accountId);
  const photo = photoName?.startsWith(prefix) && /^[\w.-]+$/.test(photoName)
    ? new File(Paths.cache, photoName) : undefined;
  const image = photo?.exists ? photo.uri : undefined;
  const hasQuestions = questions.length > 0 && questions.every(({ prompt }) => prompt.trim());

  async function pickPhoto(camera: boolean) {
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        Alert.alert('Camera access needed', 'You can choose a photo from your library.');
        return;
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8 };
      const result = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled) return;
      const source = new File(result.assets[0].uri);
      const next = new File(Paths.cache, `${prefix}${Date.now()}${source.extension}`);
      await source.copy(next);
      update({ photoName: next.name, photoUploadKey: randomUUID(), assetId: undefined });
      if (photo?.exists) photo.delete();
    } catch {
      Alert.alert('Could not add the photo', 'Try choosing another photo.');
    }
  }

  function chooseTemplate() {
    if (!templates.length) {
      router.push('/templates');
      return;
    }
    setDialog('choose');
  }

  function saveTemplate(name: string) {
    if (!sessionId || !hasQuestions) return;
    setDialog(undefined);
    void api.createTemplate(name, questions, sessionId).then(async () => {
      await refresh();
      Alert.alert('Template saved');
    }).catch(() => Alert.alert('Could not save template'));
  }

  async function publish() {
    if (!draft || !key || (!image && !draft.assetId) || !title.trim() || !hasQuestions || publishing || finished.current) return;
    setPublishing(true);
    try {
      const pending = { ...draft, photoUploadKey: draft.photoUploadKey ?? randomUUID() };
      setDraft(pending);
      await AsyncStorage.setItem(key, JSON.stringify(pending));
      const round = await createRound({
        title: title.trim(), imageUri: image, assetId: draft.assetId, photoUploadKey: pending.photoUploadKey,
        questions, friendIds, groupIds,
        idempotencyKey: draft.idempotencyKey,
      }, async (assetId) => {
        const saved = { ...pending, assetId };
        setDraft(saved);
        await AsyncStorage.setItem(key, JSON.stringify(saved)).catch(() => {});
      });
      finished.current = true;
      await AsyncStorage.removeItem(key).catch(() => {});
      if (photo?.exists) {
        try { photo.delete(); } catch { /* The round has already been published. */ }
      }
      router.replace({ pathname: '/round/[id]', params: { id: round.id } });
      if (round.shareUrl) void Share.share({ message: round.shareUrl }).catch(() => Alert.alert('Open the round to share your link.'));
    } catch (error) {
      const status = error instanceof ResponseError ? error.response.status : undefined;
      const expiredPhoto = draft.assetId && error instanceof ResponseError && status === 404
        && (await error.response.json().catch(() => null))?.code === 'PHOTO_NOT_FOUND';
      if (expiredPhoto) {
        update({ assetId: undefined, step: image ? 'send' : 'moment' });
        Alert.alert('The saved upload expired', image ? 'Send again to re-upload your photo.' : 'Choose your photo again.');
      } else if (status === 429) {
        Alert.alert('Photo upload limit reached', 'Wait a moment before uploading another photo.');
      } else {
        Alert.alert('Could not send round', 'Check your connection and that the selected friends can still receive invites.');
      }
    } finally {
      setPublishing(false);
    }
  }

  const header = <Header title="New round"
    right={<Button label="Done" variant="ghost" onPress={() => router.back()} disabled={publishing} />} />;
  const templateDialog = dialog && (
    <Dialog title={dialog === 'choose' ? 'Use a template' : 'Save as template'} onClose={() => setDialog(undefined)}>
      {dialog === 'choose' ? templates.map((template) => (
        <Button key={template.id} label={template.title} variant="secondary" onPress={() => {
          update({ questions: template.questions });
          setDialog(undefined);
        }} />
      )) : <DialogPrompt label="Template name" submitLabel="Save template" maxLength={80} onSubmit={saveTemplate} />}
    </Dialog>
  );

  if (step === 'questions') {
    return <Screen>
      <QuestionEditor value={questions} contentStyle={styles.content} onChange={(value) => update({ questions: value })}
        header={<>
          {header}
          <Button label="Use a template" onPress={chooseTemplate} variant="secondary" />
          <Text style={styles.heading}>Questions</Text>
          <Text style={styles.note}>Hold and drag to reorder.</Text>
        </>}
        footer={<>
          <Button label="Preview and send" disabled={!hasQuestions} onPress={() => update({ step: 'send' })} />
          <Button label="Save as template" variant="secondary" disabled={!sessionId || !hasQuestions} onPress={() => setDialog('save')} />
          <Button label="Back" variant="ghost" onPress={() => update({ step: 'moment' })} />
        </>}
      />
      {templateDialog}
    </Screen>;
  }

  return <Screen>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      {header}
      {step === 'moment' ? <>
        {image ? <Image source={{ uri: image }} style={styles.photo} /> : null}
        {photoName && !image && !draft.assetId ? <Text style={styles.note}>Choose your photo again to continue.</Text> : null}
        <View style={styles.photoButtons}>
          <Button label="Take photo" icon="camera-outline" onPress={() => void pickPhoto(true)} variant="secondary" />
          <Button label="Choose photo" icon="images-outline" onPress={() => void pickPhoto(false)} variant="ghost" />
        </View>
        <TextField label="Title" value={title} onChangeText={(value) => update({ title: value })} placeholder="Jules’s karaoke comeback" maxLength={80} />
        <Button label="Continue" disabled={!image && !draft.assetId || !title.trim()} onPress={() => update({ step: 'send' })} />
        <Button label="Use a template" variant="secondary" onPress={chooseTemplate} />
        <Button label="Edit questions" variant="ghost" onPress={() => update({ step: 'questions' })} />
      </> : null}
      {step === 'send' ? <>
        <Card>
          {image ? <Image source={{ uri: image }} style={styles.preview} /> : null}
          {!image && draft.assetId ? <Text style={styles.note}>Photo is ready to send.</Text> : null}
          <Text style={styles.heading}>{title}</Text>
          {questions.map((question) => <Text style={styles.question} key={question.id}>{question.prompt}</Text>)}
        </Card>
        {!image && !draft.assetId ? <Button label="Choose a photo again" variant="secondary" onPress={() => update({ step: 'moment' })} /> : null}
        <Text style={styles.heading}>Send to</Text>
        <RecipientPicker {...{ friendIds, groupIds }}
          setFriendIds={(value) => update({ friendIds: value })}
          setGroupIds={(value) => update({ groupIds: value })} />
        <Button label={publishing ? 'Sending…' : 'Send to friends'} onPress={() => void publish()}
          disabled={publishing || !hasQuestions || (!image && !draft.assetId) || (!friendIds.length && !groupIds.length)} />
        <Button label="Edit questions" variant="ghost" disabled={publishing} onPress={() => update({ step: 'questions' })} />
      </> : null}
    </ScrollView>
    {templateDialog}
  </Screen>;
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: 56 },
  photo: { width: '100%', height: 250, borderRadius: 22, marginBottom: spacing.sm },
  preview: { width: '100%', height: 180, borderRadius: 15, marginBottom: spacing.md },
  photoButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  heading: { ...typography.heading, color: colors.ink, marginBottom: spacing.xs },
  note: { ...typography.caption, color: colors.muted, marginBottom: spacing.sm },
  question: { ...typography.body, color: colors.ink, paddingVertical: spacing.xs },
}));
