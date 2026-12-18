import { useState } from 'react';
import { Linking, Text } from 'react-native';
import { describeApiError } from '@/api-errors';
import { apiBaseUrl } from '@/api';
import { ActionFooter, AppDialog, Button, Dialog, Notice } from '@/design-system/ui';
import { useSession } from '@/state';
import { spacing, themedStyles, typography } from '@/design-system/tokens';

export function TermsLink() {
  const [error, setError] = useState('');
  const styles = useStyles();
  return <>
    <Text style={styles.copy}>By agreeing, you confirm you’re 18 or older. Before uploading, get permission to use the photo and ask everyone shown.</Text>
    <Text style={styles.copy}>If self-ratings are enabled, only ask friends to rate your looks in a private round you host. Use a solo photo. Never rank people by their looks.</Text>
    <Button label="Read the Terms of Use" variant="ghost" onPress={() => {
      setError('');
      void Linking.openURL(`${apiBaseUrl}/terms`).catch(() => setError('Couldn’t open the Terms of Use. Try again.'));
    }} />
    {error && <Notice message={error} />}
  </>;
}

export function TermsRecovery({ onAccepted, message, secondary }: {
  onAccepted?: () => void; message?: string; secondary?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const styles = useStyles();
  return <>
    <Text style={styles.copy}>{message ?? 'Review the updated Terms of Use to continue.'}</Text>
    <Button label="Review terms" variant={secondary ? 'secondary' : 'primary'} onPress={() => setOpen(true)} />
    {open && <TermsConsent onClose={() => setOpen(false)} onAccepted={onAccepted} />}
  </>;
}

export function TermsConsent({ onClose, global, onAccepted }: { onClose: () => void; global?: boolean; onAccepted?: () => void }) {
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
      onAccepted?.();
    } catch (cause) {
      const { message } = await describeApiError(cause, 'Couldn’t save your agreement. Try again.');
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  const ConsentDialog = global ? AppDialog : Dialog;
  return <ConsentDialog title="Terms of Use" onClose={onClose}>
    <Text style={styles.copy}>Review the updated terms to use friends, groups and online templates, post rounds, upload photos or edit your profile.</Text>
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
