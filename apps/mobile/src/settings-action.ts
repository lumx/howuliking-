import { useRef, useState } from 'react';
import { describeApiError } from '@/api-errors';
import { AuthError, CodeVerificationError } from '@/state';
import { spacing, themedStyles, typography } from '@/theme';

export function useSettingsAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const running = useRef(false);

  async function perform(action: () => Promise<void>, onError: (message: string) => void = setError) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      const message = cause instanceof AuthError || cause instanceof CodeVerificationError || (cause instanceof Error && cause.constructor === Error)
        ? cause.message : (await describeApiError(cause, 'Couldn’t complete that action. Try again.')).message;
      onError(message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { busy, error, setError, perform };
}

export const useSettingsStyles = themedStyles((colors) => ({
  name: { ...typography.item, color: colors.ink },
  detail: { ...typography.body, color: colors.muted, marginBottom: spacing.md },
}));
