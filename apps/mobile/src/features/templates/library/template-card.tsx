import { View } from 'react-native';
import { TemplateHighlight } from '@/features/templates/listing-podium';
import { useStyles } from './styles';
import { type TemplateRow, libraryDetail } from './model';

export function TemplateCard({ item, search = '', onPreview, onManage }: {
  item: TemplateRow;
  search?: string;
  onPreview: () => void;
  onManage?: () => void;
}) {
  const styles = useStyles();
  const detail = libraryDetail(item, search);
  return <View style={styles.highlightRow}>
    <TemplateHighlight template={item} title={item.title} detail={detail} preview={{
      label: `${item.title}, ${detail}`, onPress: onPreview,
      options: onManage && { label: `Options for ${item.title}`, onPress: onManage },
    }} />
  </View>;
}
