import { TemplatesApi } from '@howuliking/api-client';
import { TemplateQuestions } from '../template-questions';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, ActivityIndicator, Text, View } from 'react-native';
import { TemplateCover } from '@/features/templates/template-art';
import { ActionFooter, Button, ErrorState, FormSection, ScreenModal, ScrollScreen } from '@/design-system/ui';
import { GalleryBack } from '@/design-system/art';
import { OwnedTemplateFavourite } from '@/features/templates/template-favourite';
import { TemplateTags } from '@/features/templates/template-tags';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { useColors } from '@/design-system/tokens';
import { useStyles } from './styles';
import { type TemplateRow, libraryStatus } from './model';

export function SourceCredit({ sourceId, sessionId, onOpen, rateOriginal = false }: {
  sourceId: string; sessionId: string; onOpen: (shareId: string) => void; rateOriginal?: boolean;
}) {
  const styles = useStyles();
  const [credit, setCredit] = useState<{ title: string; shareId: string }>();
  useEffect(() => {
    const request = new AbortController();
    new TemplatesApi(createApiConfiguration({ sessionId })).getTemplate({ id: sourceId }, { signal: request.signal }).then(value => {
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
  return <ScreenModal onRequestClose={onClose} onShow={() => {
    if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, 'focus');
  }}>
    <ScrollScreen accent="templates" accessibilityViewIsModal footer={item && <ActionFooter pinned>
      <Button label={latest ? 'Apply my edits to this version' : 'Use in a round'} onPress={onUse} />
    </ActionFooter>}>
      <View style={styles.previewContent}>
        <View style={styles.previewTop}>
          <GalleryBack label={latest ? 'Back to editing' : 'Back to Templates'} onPress={onClose} />
          <Text ref={title} accessible accessibilityRole="header" style={[styles.cardTitle, styles.previewHeading]}>{latest ? 'Latest version' : saved ? 'Template saved' : 'Template preview'}</Text>
          {!latest && sessionId && item?.listed && item.shareId && <OwnedTemplateFavourite key={item.shareId}
            name={item.title} shareId={item.shareId} sessionId={sessionId} />}
        </View>
        {item ? <>
          <View style={styles.previewMetadata}>
            <TemplateCover template={item} title={item.title} count={item.questions.length} />
            {!item.builtIn && <Text style={styles.previewDetails}>{libraryStatus(item)}</Text>}
            {item.description && item.description.trim() !== item.title.trim() ? <Text style={styles.description}>{item.description}</Text> : null}
            <TemplateTags ids={item.tagIds} />
          </View>
          <TemplateQuestions prompts={item.questions.map(question => question.prompt)} />
          {item.sourceId && sessionId && <SourceCredit key={`${sessionId}:${item.sourceId}`} sourceId={item.sourceId} sessionId={sessionId}
            rateOriginal={!latest && item.borrowed} onOpen={onSource} />}
        </> : error ? <ErrorState message={error} action={onRetry ? { label: 'Retry', onPress: onRetry } : undefined} />
          : <ActivityIndicator accessibilityLabel="Loading template" color={colors.action} />}
      </View>
    </ScrollScreen>
  </ScreenModal>;
}
