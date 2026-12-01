import { useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { apiBaseUrl } from '@/api';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { submitSafetyReport } from '@/report-submission';
import { useSession } from '@/state';
import { Dialog } from './dialog';
import { ActionFooter, Button, Notice, TextField } from './ui';

type Props = {
  type: 'ACCOUNT' | 'ROUND' | 'TEMPLATE' | 'PHOTO';
  target: string;
  onClose: () => void;
  onSent: () => void;
  onUnavailable?: (status: number) => void;
};

export function SafetyReportDialog({ type, target, onClose, onSent, onUnavailable }: Props) {
  const { user, sessionId } = useSession();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const [reportAttempted, setReportAttempted] = useState(false);
  const live = useRef(true);
  const sending = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const photoPrefix = type === 'PHOTO' ? 'Round photo: ' : '';
  const details = reason.trim();
  const explanation = details ? photoPrefix + details : {
    PHOTO: 'Round photo', TEMPLATE: 'Inappropriate or unwanted template', ACCOUNT: '', ROUND: '',
  }[type];
  const optionalDetails = type === 'PHOTO' || type === 'TEMPLATE';

  async function send() {
    if (sending.current || !user || !sessionId) return;
    if (!explanation) {
      setReportAttempted(true);
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await submitSafetyReport(user.id, sessionId, type === 'PHOTO' ? 'ROUND' : type, target, explanation);
      if (live.current) onSent();
    } catch (cause) {
      const problem = await describeApiError(cause, 'Couldn’t send this report.');
      if (!live.current) return;
      if ((problem.status === 401 || problem.status === 404) && onUnavailable) onUnavailable(problem.status);
      else if (writeOutcomeUncertain(problem.status)) setUncertain(true);
      else { setUncertain(false); setError(problem.message); }
    } finally {
      sending.current = false;
      if (live.current) setBusy(false);
    }
  }
  return <Dialog title={`Report this ${type.toLowerCase()}`} onClose={() => { if (!sending.current) onClose(); }}>
    <TextField label={optionalDetails ? 'Add details (optional)' : 'Tell us what happened'} value={reason} onChangeText={setReason}
      required={!optionalDetails} error={reportAttempted && !explanation ? 'Tell us what happened.' : undefined}
      editable={!busy && !uncertain} maxLength={400 - photoPrefix.length} multiline />
    <ActionFooter>
      {uncertain && <Notice message="We couldn’t confirm whether your report was sent." action={{
        label: 'Contact support', onPress: () => { void Linking.openURL(`${apiBaseUrl}/support`).catch(() => {
          if (live.current) setError(`Couldn’t open support. Visit ${apiBaseUrl}/support.`);
        }); },
      }} />}
      <Notice message={error} />
      <Button label={busy ? 'Sending…' : uncertain ? 'Retry same report' : 'Send report'} disabled={!sessionId || busy} onPress={send} />
    </ActionFooter>
  </Dialog>;
}
