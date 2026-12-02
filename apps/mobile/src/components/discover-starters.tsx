import { Pressable, StyleSheet, Text, View } from 'react-native';
import { listRowInsets, spacing, themedStyles, typography, useColors } from '@/theme';
import { GalleryIcon } from './gallery-icon';
import { TemplateHighlight, templatePositions } from './listing-podium';
import { TemplateThumbnail } from './template-art';

const starters = [
  { id: '6986dde7-62c6-4560-8431-67f2d9eaecf6', title: 'Game night', tagIds: ['games'], questionCount: 3 },
  { id: 'dbb933f2-8ba9-4a3b-9658-2ac04609c566', title: 'Kitchen experiment', tagIds: ['cooking'], questionCount: 3 },
  { id: '3ab566dd-2267-4b81-8cc6-324241ac64ab', title: 'Karaoke', tagIds: ['karaoke'], questionCount: 3 },
  { id: 'b3020e5b-1262-4105-b1f0-2a75ec4b6b3d', title: 'Sunday brunch', tagIds: ['brunch'], questionCount: 3 },
];

export function DiscoverStarters({ onPreview }: { onPreview: (id: string) => void }) {
  const styles = useStyles();
  const colors = useColors();

  return <View style={styles.section}>
    <Text accessibilityRole="header" style={styles.heading}>Starter templates</Text>
    {starters.map((template, index) => {
      const { id, title, questionCount } = template;
      const position = templatePositions[index];
      const questions = `${questionCount} ${questionCount === 1 ? 'question' : 'questions'}`;
      const detail = position ? `how u liking? · ${questions}` : questions;
      return <Pressable key={id} accessibilityRole="button" accessibilityLabel={`${title}, ${detail}`}
        accessibilityHint="Opens template preview" onPress={() => onPreview(id)}
        style={({ pressed }) => [!position && styles.compact, pressed && styles.pressed]}>
        {position ? <TemplateHighlight position={position} template={template} title={title} detail={detail} discovery preferTopic /> : <>
          <View style={styles.copy}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.detail}>{detail}</Text>
          </View>
          <TemplateThumbnail template={template} size={26} preferTopic />
          <GalleryIcon name="chevron-forward" size={16} color={colors.muted} />
        </>}
      </Pressable>;
    })}
  </View>;
}

const useStyles = themedStyles(colors => ({
  section: { gap: spacing.sm, marginTop: spacing.md },
  heading: { ...typography.section, color: colors.ink },
  compact: { ...listRowInsets, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48,
    paddingVertical: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { ...typography.item, color: colors.ink },
  detail: { ...typography.caption, color: colors.muted },
  pressed: { opacity: 0.72 },
}));
