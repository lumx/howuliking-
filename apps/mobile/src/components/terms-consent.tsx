import { useState } from 'react';
import { Linking, Text } from 'react-native';
import { describeApiError } from '@/api-errors';
import { apiBaseUrl } from '@/api';
import { AppDialog, Dialog } from '@/components/dialog';
import { ActionFooter, Button, Notice } from '@/components/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/theme';

export function TermsLink() {
  const [error, setError] = useState('');
  return <>
    <Button label="Read the Terms of Use" variant="ghost" onPress={() => {
      setError('');
      void Linking.openURL(`${apiBaseUrl}/terms`).catch(() => setError('Couldn’t open the Terms of Use. Try again.'));
    }} />
    {error && <Notice message={error} />}
  </>;
}

export function TermsConsent({ onClose, global }: { onClose: () => void; global?: boolean }) {
  const { acceptTerms } = useSession();
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function agree() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await acceptTerms();
      onClose();
    } catch (cause) {
      const { message } = await describeApiError(cause, 'Couldn’t save your agreement. Try again.');
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  const ConsentDialog = global ? AppDialog : Dialog;
  return <ConsentDialog title="Terms of Use" onClose={onClose}>
    <Text style={styles.copy}>Agree to the Terms of Use before you post, upload photos, or edit your profile.</Text>
    <ActionFooter>
      <TermsLink />
      {error && <Notice message={error} />}
      <Button label={busy ? 'Saving…' : 'Agree to the Terms of Use'} disabled={busy} onPress={agree} />
    </ActionFooter>
  </ConsentDialog>;
}

const useStyles = themedStyles((colors) => ({
  copy: { ...typography.body, color: colors.ink, marginBottom: spacing.sm },
}));
