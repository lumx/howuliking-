import { type ComponentRef, type ReactNode, type Ref, useState } from 'react';
import { Image, Text, type TextInput, View } from 'react-native';
import { Button, ButtonRow, FieldError, SectionHeading, TextField } from '@/design-system/ui';
import { type Question } from '@/api';
import { radius } from '@/design-system/tokens';
import { testIds } from '@/test-ids';
import { frameRectangles, photoSizeAfterRotation, type PhotoFrame } from '@/photo-framing';
import { CropPreview, usePhotoSize } from '@/features/photos/crop-preview';
import { PhotoProgressBar, PhotoProgressSummary, RoundProgressRing, type PhotoProgress, type RoundPhotoProgress } from '@/features/photos/photo-progress-bar';
import { deadlineLabel } from '@/features/rounds/round-deadline';
import type { PhotoOverlay } from '@/photo-overlays';
import { useStyles, roundPhotoAspectRatio } from './styles';

type FramedPhoto = { uri: string; frame?: PhotoFrame; overlays?: PhotoOverlay[] };

export function MomentFields({ title, image, photoEditor, uploaded, photoFeedback, photoRequiredError, titleFeedback, titleRef, onTitleFocus, busy, preparing, setTitle, pickPhoto }: {
  title: string;
  image?: FramedPhoto;
  photoEditor?: ReactNode;
  uploaded: boolean;
  photoFeedback: ReactNode;
  photoRequiredError?: string;
  titleRef: Ref<ComponentRef<typeof TextInput>>;
  onTitleFocus: () => void;
  preparing: boolean;
  titleFeedback?: string;
  busy: boolean;
  setTitle: (value: string) => void;
  pickPhoto: (camera: boolean) => void;
}) {
  const styles = useStyles();
  return (
    <>
      <View style={styles.photoField}>
        {photoEditor ?? (image ? <View style={styles.photoChoice}>
          <DraftPhotoPreview photo={image} label="Selected round photo" compact
            progress={preparing ? { label: 'Saving photo to draft…' } : undefined} />
          <Text style={styles.photoLabel}>Round photo</Text>
        </View> : <Text style={styles.photoLabel}>Round photo (required)</Text>)}
        {photoFeedback}
        {!photoEditor && <View style={styles.photoActions}><ButtonRow>
          <Button testID={testIds.draft.choosePhoto} label={image || uploaded ? 'Change photo' : 'Choose photo'}
            icon="images-outline" variant="ghost" disabled={busy} onPress={() => pickPhoto(false)} />
          <Button label="Take photo" icon="camera-outline" variant="ghost" disabled={busy} onPress={() => pickPhoto(true)} />
        </ButtonRow></View>}
        {photoRequiredError && <FieldError message={photoRequiredError} />}
      </View>
      <TextField ref={titleRef} onFocus={onTitleFocus} testID={testIds.draft.title} label="What are we rating?" required value={title} onChangeText={setTitle}
        placeholder="Friday pizza night" maxLength={80} editable={!busy} error={titleFeedback} spaceAfter={false} />
    </>
  );
}

export function DraftPhotoPreview({ photo: { uri, frame, overlays }, label, compact = false, progress, sendProgress }: {
  photo: FramedPhoto; label: string; compact?: boolean; progress?: PhotoProgress; sendProgress?: RoundPhotoProgress;
}) {
  const styles = useStyles();
  const { dimensions } = usePhotoSize(uri);
  const [availableWidth, setAvailableWidth] = useState(0);
  const aspect = compact ? 1 : roundPhotoAspectRatio;
  const oriented = dimensions && frame && photoSizeAfterRotation(dimensions, frame.rotation);
  const crops = oriented && frame && frameRectangles(oriented.width, oriented.height, frame);
  const crop = crops ? (compact ? crops.thumb : crops.detail) : dimensions && { x: 0, y: 0, ...dimensions };
  const width = crop && Math.min(availableWidth, availableWidth / aspect * crop.width / crop.height);
  return <View style={compact ? styles.selectedPhoto : styles.previewPhoto}
    onLayout={event => setAvailableWidth(event.nativeEvent.layout.width)}>
    {dimensions && crop && width ? <CropPreview uri={uri} dimensions={dimensions} crop={crop} detail={crops?.detail}
      frame={frame} overlays={overlays} width={width} cornerRadius={compact ? radius.control : radius.surface} label={label} />
      : <Image source={{ uri }} accessible accessibilityLabel={label} resizeMode="contain" style={styles.loadingPhoto} />}
    {progress && <View pointerEvents="none" style={styles.photoProgressOverlay}>
      <PhotoProgressBar {...progress} overlay />
    </View>}
    {sendProgress && <View pointerEvents="none" style={styles.photoProgressOverlay}>
      <RoundProgressRing {...sendProgress} overlay />
    </View>}
  </View>;
}

export function MomentPreview({ title, image, questions, closesAt, votingDurationMinutes, uploaded, progress, sendProgress, momentActions, questionsAction }: {
  title: string;
  image?: FramedPhoto;
  questions: Question[];
  closesAt?: string;
  votingDurationMinutes?: number;
  uploaded?: boolean;
  progress?: PhotoProgress;
  sendProgress?: RoundPhotoProgress;
  momentActions?: ReactNode;
  questionsAction?: ReactNode;
}) {
  const styles = useStyles();
  return (
    <View style={styles.previewSections}>
      <View style={styles.previewMedia}>
        {image ? <DraftPhotoPreview photo={image} label={`Photo for ${title}`} sendProgress={sendProgress} />
          : sendProgress ? <RoundProgressRing {...sendProgress} />
            : !progress && <Text style={styles.caption}>{uploaded ? 'Photo is ready to send.' : 'Choose your photo again to send this round.'}</Text>}
        {sendProgress && <PhotoProgressSummary {...sendProgress} />}
        {progress && <PhotoProgressSummary {...progress} />}
        <Text style={styles.caption}>Voting closes {closesAt ? 'on ' : ''}{deadlineLabel(closesAt, votingDurationMinutes)}</Text>
        {momentActions}
      </View>
      <View>
        <SectionHeading title="Questions" action={questionsAction} divided />
        <View style={styles.previewQuestions}>
          {questions.map((question) => <Text style={styles.question} key={question.id}>{question.prompt}</Text>)}
        </View>
      </View>
    </View>
  );
}
