import { useContext } from 'react';
import { View } from 'react-native';
import { ScreenAccent } from '../layout/screen-context';
import { themedStyles, spacing } from '../tokens';
import { FeedbackMessage, useNoticeAnnouncement, type FeedbackAction } from './feedback';

export function ErrorState({ message, action }: { message: string; action?: FeedbackAction }) {
  const styles = useStyles();
  const accent = useContext(ScreenAccent);
  useNoticeAnnouncement(message, true);
  return (
    <View style={styles.errorState}>
      <FeedbackMessage message={message} tone="error" variant="recovery" action={action} actionAccent={accent} />
    </View>
  );
}

const useStyles = themedStyles(() => ({
  errorState: { marginVertical: spacing.sm },
}));
