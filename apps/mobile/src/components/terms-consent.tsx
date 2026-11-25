import { useState } from 'react';
import { Alert, Linking, Text } from 'react-native';
import { ResponseError } from '@howuliking/api-client';
import { apiBaseUrl } from '@/api';
import { AppDialog, Dialog } from '@/components/dialog';
import { Button } from '@/components/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/theme';

export function TermsLink() {
  return <Button label="Read the Terms of Use" variant="ghost" onPress={() => {
    void Linking.openURL(`${apiBaseUrl}/terms`).catch(() => Alert.alert('Couldn’t open the Terms of Use'));
  }} />;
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
      const problem = cause instanceof ResponseError
        ? await cause.response.json().catch(() => null) as { detail?: string } | null
        : null;
      setError(problem?.detail ?? 'Couldn’t save your agreement. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const ConsentDialog = global ? AppDialog : Dialog;
  return <ConsentDialog title="Terms of Use" onClose={onClose}>
    <Text style={styles.copy}>Agree to the Terms of Use before you post, upload photos, or edit your profile.</Text>
    <TermsLink />
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    <Button label={busy ? 'Saving…' : 'Agree to the Terms of Use'} disabled={busy} onPress={agree} />
  </ConsentDialog>;
}

const useStyles = themedStyles((colors) => ({
  copy: { ...typography.body, color: colors.ink, marginBottom: spacing.sm },
  error: { ...typography.caption, color: colors.danger, marginBottom: spacing.sm },
}));
