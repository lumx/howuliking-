import { useState } from 'react';
import { Platform, Text, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { deadlineIssue, deadlineLabel } from '@/round-deadline';
import { spacing, themedStyles, typography } from '@/theme';
import { Button, FieldError, TextField } from './ui';
import { Dialog } from './dialog';

export function RoundDeadlineField({ value, error, disabled, onChange }: {
  value?: string; error?: string; disabled?: boolean; onChange: (value?: string) => void;
}) {
  const styles = useStyles();
  const [picked, setPicked] = useState<Date>();
  const [webInput, setWebInput] = useState('');
  const [pickerError, setPickerError] = useState<string>();

  function apply(date: Date) {
    if (!Number.isFinite(date.getTime())) return false;
    const instant = date.toISOString();
    const issue = deadlineIssue(instant);
    setPickerError(issue);
    if (issue) return false;
    onChange(instant);
    setPicked(undefined);
    return true;
  }

  function open() {
    setPickerError(undefined);
    const initial = new Date(value && !deadlineIssue(value) ? value : Date.now() + 14 * 24 * 60 * 60 * 1000);
    initial.setSeconds(0, 0);
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({ mode: 'date', value: initial, minimumDate: new Date(), onValueChange: (_, day) => {
        DateTimePickerAndroid.open({ mode: 'time', value: day, onValueChange: (_, time) => {
          day.setHours(time.getHours(), time.getMinutes(), 0, 0);
          apply(day);
        } });
      } });
    } else {
      const local = new Date(initial.getTime() - initial.getTimezoneOffset() * 60_000);
      setWebInput(local.toISOString().slice(0, 16));
      setPicked(initial);
    }
  }

  return <View style={styles.field}>
    <Text style={styles.label}>Voting closes</Text>
    <Button label={deadlineLabel(value)} accessibilityLabel={`Voting closes, ${deadlineLabel(value)}`}
      variant="secondary" disabled={disabled} onPress={open} />
    {value && <Button label="Use 14-day default" variant="ghost" disabled={disabled}
      onPress={() => { setPickerError(undefined); onChange(undefined); }} />}
    {!picked && (pickerError || error) && <FieldError message={pickerError || error!} />}
    {picked && <Dialog title="Voting closes" onClose={() => setPicked(undefined)}>
      {Platform.OS === 'ios' ? <DateTimePicker mode="datetime" display="spinner" minimumDate={new Date()} value={picked}
        onValueChange={(_, date) => { setPicked(date); setPickerError(undefined); }} />
        : <TextField label="Local date and time" value={webInput} placeholder="YYYY-MM-DDTHH:mm"
          onChangeText={value => { setWebInput(value); setPickerError(undefined); }} />}
      {pickerError && <FieldError message={pickerError} />}
      <Button label="Set closing time" onPress={() => {
        const date = Platform.OS === 'ios' ? picked : new Date(webInput);
        if (!Number.isFinite(date.getTime())) setPickerError('Enter a date and time.');
        else apply(date);
      }} />
    </Dialog>}
  </View>;
}

const useStyles = themedStyles(colors => ({
  field: { gap: spacing.xs },
  label: { ...typography.item, color: colors.ink },
}));
