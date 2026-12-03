import { useState } from 'react';
import { Platform, Text, View, useColorScheme } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import {
  deadlineIssue, deadlineLabel, defaultVotingDurationMinutes, futureDeadlineMinute, localDateTimeValue, parseLocalDateTime,
  splitVotingDuration, votingDurationFromParts,
} from '@/round-deadline';
import { radius, spacing, themedStyles, typography, useColors } from '@/theme';
import { Button, ButtonRow, FieldError, FormField, Segments, TextField, useContentWidth } from './ui';
import { Dialog } from './dialog';

const modes = [{ key: 'timer', label: 'Timer' }, { key: 'date', label: 'Date and time' }] as const;
const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const units = ['days', 'hours', 'minutes'] as const;
const unitLabels = { days: 'Days', hours: 'Hours', minutes: 'Minutes' };
const quickClosingMinutes = [5, 10, 15];
const presetRows = [
  [{ label: '15 min', minutes: 15 }, { label: '1 hour', minutes: 60 }],
  [{ label: '1 day', minutes: 24 * 60 }, { label: '14 days', minutes: defaultVotingDurationMinutes }],
] as const;
const webDateTimeStyle = {
  borderRadius: radius.control, minHeight: 48, minWidth: 0, paddingInline: spacing.sm, font: 'inherit',
};

export function RoundDeadlineField({ value, durationMinutes, error, disabled, onChange }: {
  value?: string;
  durationMinutes?: number;
  error?: string;
  disabled?: boolean;
  onChange: (closesAt?: string, votingDurationMinutes?: number) => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const colorScheme = useColorScheme();
  const { onLayout, availableWidth, textWidth } = useContentWidth();
  const [mode, setMode] = useState<(typeof modes)[number]['key']>();
  const [duration, setDuration] = useState({ days: '', hours: '', minutes: '' });
  const [pickedDate, setPickedDate] = useState(() => new Date());
  const [webInput, setWebInput] = useState('');
  const [pickerError, setPickerError] = useState<string>();
  const summary = deadlineLabel(value, durationMinutes);
  const timer = votingDurationFromParts(Number(duration.days), Number(duration.hours), Number(duration.minutes));

  function chooseDuration(totalMinutes: number) {
    const { days, hours, minutes } = splitVotingDuration(totalMinutes);
    setDuration({ days: String(days), hours: String(hours), minutes: String(minutes) });
    setPickerError(undefined);
  }

  function chooseClosingTime(date: Date) {
    setPickedDate(date);
    setWebInput(localDateTimeValue(date));
    setPickerError(undefined);
  }

  function open() {
    chooseClosingTime(value && !deadlineIssue(value) ? new Date(value) : futureDeadlineMinute(defaultVotingDurationMinutes));
    chooseDuration(durationMinutes ?? defaultVotingDurationMinutes);
    setMode(value ? 'date' : 'timer');
  }

  function save() {
    if (disabled) return;
    if (mode === 'timer') {
      if (timer === undefined) {
        setPickerError('Choose a timer from 1 minute to 14 days, with up to 23 hours and 59 minutes per day.');
        return;
      }
      onChange(undefined, timer === defaultVotingDurationMinutes ? undefined : timer);
    } else {
      const date = Platform.OS === 'web' ? parseLocalDateTime(webInput) : pickedDate;
      if (!date) {
        setPickerError('Choose a valid local date and time.');
        return;
      }
      const closesAt = date.toISOString();
      const issue = deadlineIssue(closesAt);
      if (issue) {
        setPickerError(issue);
        return;
      }
      onChange(closesAt);
    }
    setMode(undefined);
  }

  function openAndroidPicker(part: 'date' | 'time') {
    DateTimePickerAndroid.open({
      mode: part, value: pickedDate, minimumDate: part === 'date' ? new Date() : undefined,
      display: part === 'time' ? 'spinner' : undefined, minuteInterval: part === 'time' ? 1 : undefined,
      onValueChange: (_, partValue) => {
        const next = new Date(pickedDate);
        if (part === 'date') next.setFullYear(partValue.getFullYear(), partValue.getMonth(), partValue.getDate());
        else next.setHours(partValue.getHours(), partValue.getMinutes(), 0, 0);
        chooseClosingTime(next);
      },
    });
  }

  return <View style={styles.field}>
    <Text style={styles.label}>Voting closes</Text>
    <Button label={summary} accessibilityLabel={`Voting closes, ${summary}`} icon="time-outline"
      variant="secondary" disabled={disabled} onPress={open} />
    {error && <FieldError message={error} />}
    {mode && <Dialog title="Voting closes" onClose={() => setMode(undefined)}>
      <View style={styles.picker} onLayout={onLayout}>
        <Segments options={modes} value={mode} disabled={disabled} onChange={(option) => {
          setMode(option);
          setPickerError(undefined);
        }} />
        {mode === 'timer' ? <>
          <Text style={styles.hint}>The timer starts when the round is published.</Text>
          <View style={styles.presets}>
            {presetRows.map(row => <ButtonRow key={row[0].minutes} minButtonWidth={104}>
              {row.map(({ label, minutes }) => {
                const selected = timer === minutes;
                return <Button key={minutes} label={label} icon={selected ? 'checkmark' : undefined}
                  accessibilityLabel={`${deadlineLabel(undefined, minutes)}${selected ? ', selected' : ''}`}
                  variant={selected && !disabled ? 'primary' : 'secondary'} disabled={disabled}
                  onPress={() => chooseDuration(minutes)} />;
              })}
            </ButtonRow>)}
          </View>
          <View style={[styles.units, textWidth < 248 && styles.stackedUnits]}>
            {units.map(unit => <View key={unit} style={styles.unit}>
              <TextField label={unitLabels[unit]} value={duration[unit]} placeholder="0" keyboardType="number-pad" spaceAfter={false}
                maxLength={2} editable={!disabled} selectTextOnFocus onChangeText={(text) => {
                  if (!/^\d{0,2}$/.test(text)) return;
                  setDuration(current => ({ ...current, [unit]: text }));
                  setPickerError(undefined);
                }} />
            </View>)}
          </View>
        </> : <>
          {Platform.OS === 'ios' ? <DateTimePicker accessibilityLabel="Local closing date and time"
            mode="datetime" display={availableWidth >= 322 ? 'inline' : 'spinner'} minimumDate={futureDeadlineMinute()}
            minuteInterval={1} disabled={disabled} value={pickedDate} onValueChange={(_, date) => chooseClosingTime(date)} />
            : Platform.OS === 'android' ? <View style={styles.dateFields}>
              <FormField label="Date" spaceAfter={false}>
                <Button label={formatDate.format(pickedDate)} accessibilityLabel={`Closing date, ${formatDate.format(pickedDate)}`}
                  variant="secondary" disabled={disabled} onPress={() => openAndroidPicker('date')} />
              </FormField>
              <FormField label="Time" spaceAfter={false}>
                <Button label={formatTime.format(pickedDate)} accessibilityLabel={`Closing time, ${formatTime.format(pickedDate)}`}
                  variant="secondary" disabled={disabled} onPress={() => openAndroidPicker('time')} />
              </FormField>
            </View> : <FormField label="Local date and time" spaceAfter={false}>
              <input type="datetime-local" aria-label="Local date and time" value={webInput} disabled={disabled}
                min={localDateTimeValue(futureDeadlineMinute())} step={60} onChange={(event) => {
                  setWebInput(event.currentTarget.value);
                  setPickerError(undefined);
                }} style={{
                  ...webDateTimeStyle,
                  colorScheme: colorScheme ?? 'light', backgroundColor: colors.paper, color: colors.ink,
                  border: `1px solid ${colors.line}`,
                }} />
            </FormField>}
          <FormField label="Close in" spaceAfter={false}>
            <ButtonRow minButtonWidth={76}>
              {quickClosingMinutes.map(minutes => <Button key={minutes} label={`${minutes} min`}
                accessibilityLabel={`Set closing time ${minutes} minutes from now`}
                variant="secondary" disabled={disabled} onPress={() => chooseClosingTime(futureDeadlineMinute(minutes))} />)}
            </ButtonRow>
          </FormField>
        </>}
        {pickerError && <FieldError message={pickerError} />}
        <Button label={mode === 'timer' ? 'Set timer' : 'Set closing time'} onPress={save} disabled={disabled} />
      </View>
    </Dialog>}
  </View>;
}

const useStyles = themedStyles(colors => ({
  field: { gap: spacing.xs },
  label: { ...typography.item, color: colors.ink },
  picker: { gap: spacing.md },
  hint: { ...typography.caption, color: colors.muted },
  presets: { gap: spacing.sm },
  units: { flexDirection: 'row', gap: spacing.sm },
  stackedUnits: { flexDirection: 'column' },
  unit: { flex: 1, minWidth: 0 },
  dateFields: { gap: spacing.sm },
}));
