import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ActivityIndicator, Text, View } from 'react-native';
import { TemplateCover } from '@/features/templates/template-art';
import { Button, ErrorState, FormSection, Notice, ScreenModal, ScrollScreen } from '@/design-system/ui';
import { GalleryBack } from '@/design-system/art';
import { OwnedTemplateFavourite } from '@/features/templates/template-favourite';
import { TemplateTags } from '@/features/templates/template-tags';
import { isApiSessionCurrent } from '@/api';
import { useColors } from '@/design-system/tokens';
import { useStyles } from './styles';
import { type TemplateRow, libraryStatus, templateClient } from './model';

export function SourceCredit({ sourceId, sessionId, onOpen, rateOriginal = false }: {
  sourceId: string; sessionId: string; onOpen: (shareId: string) => void; rateOriginal?: boolean;
}) {
  const styles = useStyles();
  const [credit, setCredit] = useState<{ title: string; shareId: string }>();
  useEffect(() => {
    const request = new AbortController();
    templateClient(sessionId).getTemplate({ id: sourceId }, { signal: request.signal }).then(value => {
      if (!request.signal.aborted && isApiSessionCurrent(sessionId) && value.listed && value.shareId) {
        setCredit({ title: value.name, shareId: value.shareId });
      }
    }).catch(() => {});
    return () => request.abort();
  }, [sourceId, sessionId]);
  if (!credit) return null;
  if (rateOriginal) return <FormSection title="Rating">
    <Text style={styles.previewDetails}>{'Original template · ' + credit.title}</Text>
    <Button label="Rate original template" icon="star-outline" variant="secondary" onPress={() => onOpen(credit.shareId)} />
  </FormSection>;
  return <Button label={'Based on ' + credit.title} variant="ghost" onPress={() => onOpen(credit.shareId)} />;
}

export function TemplatePreview({ item, sessionId, latest, saved, error, onRetry, onUse, onSource, onClose }: {
  item?: TemplateRow;
  sessionId?: string;
  latest: boolean;
  saved: boolean;
  error?: string;
  onRetry?: () => void;
  onUse: () => void;
  onSource: (id: string) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const title = useRef<ComponentRef<typeof Text>>(null);
  const [shown, setShown] = useState(false);
  return <ScreenModal onRequestClose={onClose} onShow={() => {
    if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
    setShown(true);
  }}>
    <ScrollScreen accent="templates" accessibilityViewIsModal>
      <View style={styles.previewContent}>
        <View style={styles.previewTop}>
          <GalleryBack label={latest ? 'Back to editing' : 'Back to Templates'} onPress={onClose} />
          <Text ref={title} accessible accessibilityRole="header" style={[styles.cardTitle, styles.previewHeading]}>{latest ? 'Latest version' : 'Template preview'}</Text>
          {!latest && sessionId && item?.listed && item.shareId && <OwnedTemplateFavourite key={item.shareId}
            name={item.title} shareId={item.shareId} sessionId={sessionId} />}
        </View>
        {saved && shown && <Notice tone="success" message="Template saved." />}
        {item ? <>
          <View style={styles.previewMetadata}>
            <TemplateCover template={item} title={item.title} count={item.questions.length} />
            {!item.builtIn && <Text style={styles.previewDetails}>{libraryStatus(item)}</Text>}
            {item.description ? <Text style={styles.previewDetails}>{item.description}</Text> : null}
            <TemplateTags ids={item.tagIds} />
          </View>
          <FormSection title="Questions in this set"><View>
            {item.questions.map((question, index) => <View key={question.id} style={[styles.prompt, index < item.questions.length - 1 && styles.promptDivider]}
              accessible accessibilityLabel={`Question ${index + 1}, ${question.prompt}`}>
              <Text style={styles.promptText}>{question.prompt}</Text><Text style={styles.promptNumber}>{index + 1}</Text>
            </View>)}
          </View></FormSection>
          {item.sourceId && sessionId && <SourceCredit key={`${sessionId}:${item.sourceId}`} sourceId={item.sourceId} sessionId={sessionId}
            rateOriginal={!latest && item.borrowed} onOpen={onSource} />}
          <Button label={latest ? 'Apply my edits to this version'
            : `Use ${item.questions.length} ${item.questions.length === 1 ? 'question' : 'questions'}`} onPress={onUse} />
        </> : error ? <ErrorState message={error} action={onRetry ? { label: 'Retry', onPress: onRetry } : undefined} />
          : <ActivityIndicator accessibilityLabel="Loading template" color={colors.action} />}
      </View>
    </ScrollScreen>
  </ScreenModal>;
}
