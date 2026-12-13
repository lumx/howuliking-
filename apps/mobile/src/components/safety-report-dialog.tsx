import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import type { ReportCategory } from '@howuliking/api-client';
import { apiBaseUrl } from '@/api';
import { describeApiError, writeOutcomeUncertain } from '@/api-errors';
import { submitSafetyReport } from '@/report-submission';
import { useSession } from '@/state';
import { ChoiceRow } from './action-row';
import { Dialog } from './dialog';
import { ActionFooter, Button, FormSection, Notice, RowGroup, TextField } from './ui';

type Reason = { category: ReportCategory; label: string; prefix?: string };
const reasons: Reason[] = [
  { category: 'SAFETY_THREAT', label: 'Child safety concern', prefix: 'Child safety concern' },
  { category: 'SAFETY_THREAT', label: 'Threat or immediate safety concern' },
  { category: 'PHOTO_WITHOUT_PERMISSION', label: 'Photo shared without permission' },
  { category: 'BULLYING_OR_APPEARANCE', label: 'Bullying, hate or appearance ranking' },
  { category: 'OTHER', label: 'Other' },
];

type Props = {
  type: 'ACCOUNT' | 'ROUND' | 'TEMPLATE' | 'PHOTO';
  target: string;
  onClose: () => void;
  onSent: () => void;
  onUnavailable?: (status: number) => void;
};

export function SafetyReportDialog({ type, target, onClose, onSent, onUnavailable }: Props) {
  const { user, sessionId } = useSession();
  const [selected, setSelected] = useState<Reason>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(true);
  const sending = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const prefix = [selected?.prefix, type === 'PHOTO' && 'Round photo'].filter(Boolean).join(' · ');
  const maxLength = 400 - (prefix ? prefix.length + 2 : 0);
  const explanation = [prefix, reason.trim()].filter(Boolean).join(': ');
  const tooLong = reason.length > maxLength;

  async function send() {
    if (sending.current || !user || !sessionId || !selected || tooLong) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await submitSafetyReport(user.id, sessionId, type, target, explanation, selected.category);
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
  return <Dialog message={type === 'TEMPLATE' ? 'Choose a reason. If a photo is involved, describe where it appears.' : 'Choose a reason.'} title={`Report this ${type.toLowerCase()}`} onClose={() => { if (!sending.current) onClose(); }}>
    <View accessibilityRole="radiogroup" accessibilityLabel="Reason for reporting">
      <RowGroup>
        {reasons.map(option => <ChoiceRow key={option.label} label={option.label} role="radio"
          checked={selected === option} onPress={() => setSelected(option)} disabled={busy || uncertain} />)}
      </RowGroup>
    </View>
    <FormSection>
      <TextField label="Add details (optional)" value={reason} onChangeText={setReason}
        editable={!busy && !uncertain} maxLength={maxLength} multiline
        error={tooLong ? `Shorten your details by ${reason.length - maxLength} characters.` : undefined} />
    </FormSection>
    <ActionFooter>
      {uncertain && <Notice message="We couldn’t confirm whether your report was sent." action={{
        label: 'Contact support', onPress: () => { void Linking.openURL(`${apiBaseUrl}/support`).catch(() => {
          if (live.current) setError(`Couldn’t open support. Visit ${apiBaseUrl}/support.`);
        }); },
      }} />}
      <Notice message={error} />
      <Button label={busy ? 'Sending…' : uncertain ? 'Retry same report' : 'Send report'}
        disabled={!sessionId || !selected || tooLong || busy} onPress={send} />
    </ActionFooter>
  </Dialog>;
}
