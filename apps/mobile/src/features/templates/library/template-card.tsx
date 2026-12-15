import { GalleryIcon, OptionsButton } from '@/design-system/ui';
import { Pressable, Text, View } from 'react-native';
import { TemplateThumbnail } from '@/features/templates/template-art';
import { TemplateHighlight, type TemplatePosition } from '@/features/templates/listing-podium';
import { TemplateTags, templateTagLabel } from '@/features/templates/template-tags';
import { useColors } from '@/design-system/tokens';
import { useStyles } from './styles';
import { type TemplateRow, libraryStatus } from './model';

export function TemplateCard({ item, position, onPreview, onManage }: {
  item: TemplateRow;
  position?: TemplatePosition;
  onPreview: () => void;
  onManage: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const { builtIn, questions } = item;
  const count = `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`;
  const detail = builtIn ? count : `${count} · ${libraryStatus(item)}`;
  const label = [item.title, detail, ...(item.tagIds ?? []).map(templateTagLabel)].join(', ');
  const options = builtIn ? undefined : { label: `Options for ${item.title}`, onPress: onManage };
  if (position) return <View style={styles.highlightRow}>
    <TemplateHighlight position={position} template={item} title={item.title} detail={detail} preview={{ label, onPress: onPreview, options }}>
      <TemplateTags ids={item.tagIds} />
    </TemplateHighlight>
  </View>;

  return (
    <View style={styles.templateRow}>
      <Pressable style={({ pressed }) => [styles.template, pressed && styles.pressed]}
        accessibilityRole="button" accessibilityLabel={label}
        accessibilityHint="Preview questions" onPress={onPreview}>
        <View style={styles.templateSummary} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.copyColumn}>
            <Text style={styles.cardTitle}>{item.title}</Text>
            <Text style={styles.count}>{detail}</Text>
            <TemplateTags ids={item.tagIds} />
          </View>
          <TemplateThumbnail template={item} />
        </View>
        {builtIn && <View pointerEvents="none" style={styles.previewIndicator}>
          <GalleryIcon name="chevron-forward" size={16} color={colors.muted} />
        </View>}
      </Pressable>
      {options && <OptionsButton {...options} />}
    </View>
  );
}
