import { GalleryIcon, OptionsButton } from '@/design-system/ui';
import { Pressable, Text, View } from 'react-native';
import { TemplateThumbnail } from '@/features/templates/template-art';
import { TemplateHighlight, templatePosterInk, type TemplatePosition } from '@/features/templates/listing-podium';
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
  const samples = questions.slice(0, 2).map(question => question.prompt);
  const action = `Preview ${questions.length > samples.length ? 'all ' : ''}${count}`;
  const status = builtIn ? undefined : libraryStatus(item);
  const label = [item.title, ...samples, status, ...(item.tagIds ?? []).map(templateTagLabel), action].filter(Boolean).join(', ');
  const ink = templatePosterInk(position);
  const posterText = ink && { color: ink };
  const details = <>
    {samples.map((prompt, index) => <Text key={index} numberOfLines={2} style={[styles.description, posterText]}>{prompt}</Text>)}
    {status && <Text style={[styles.count, posterText]}>{status}</Text>}
    <TemplateTags ids={item.tagIds} />
    <Text style={[styles.previewAction, posterText]}>{action}</Text>
  </>;
  const options = builtIn ? undefined : { label: `Options for ${item.title}`, onPress: onManage };
  if (position) return <View style={styles.highlightRow}>
    <TemplateHighlight position={position} template={item} title={item.title} detail={details} preview={{ label, onPress: onPreview, options }} />
  </View>;

  return (
    <View style={styles.templateRow}>
      <Pressable style={({ pressed }) => [styles.template, pressed && styles.pressed]}
        accessibilityRole="button" accessibilityLabel={label}
        accessibilityHint="Preview questions" onPress={onPreview}>
        <View style={styles.templateSummary} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.copyColumn}>
            <Text style={styles.cardTitle}>{item.title}</Text>
            {details}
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
