import { useState } from 'react';
import { Platform, Text, View, useColorScheme, useWindowDimensions } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import {
  deadlineIssue, deadlineLabel, durationLabel, defaultVotingDurationMinutes, futureDeadlineMinute, isVotingDurationMinutes, localDateTimeValue, parseLocalDateTime,
  splitVotingDuration, votingDurationFromParts,
} from '@/features/rounds/round-deadline';
import { radius, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';
import {
  ActionFooter, Button, ButtonRow, Dialog, FieldError, FormField, FormSection, Segments, TextField,
  useContentWidth,
} from '@/design-system/ui';

const modes = [{ key: 'timer', label: 'Timer' }, { key: 'date', label: 'Date and time' }] as const;
const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const units = ['days', 'hours', 'minutes'] as const;
const unitLabels = { days: 'Days', hours: 'Hours', minutes: 'Minutes' };
const timerShortcutRows = [
  [{ label: '5 min', minutes: 5 }, { label: '15 min', minutes: 15 }],
  [{ label: '1 hour', minutes: 60 }, { label: '3 hours', minutes: 180 }],
] as const;
const dateShortcutRows = [
  [{ label: '15 min', minutes: 15 }, { label: '1 hour', minutes: 60 }],
  [{ label: '1 day', minutes: 24 * 60 }, { label: '7 days', minutes: 7 * 24 * 60 }],
] as const;
const timerRangeMessage = 'Choose a timer from 1 minute to 14 days, with up to 23 hours and 59 minutes per day.';
export function RoundDeadlineField({ value, durationMinutes, error, disabled, onOpen, onChange }: {
  value?: string;
  durationMinutes?: number;
  error?: string;
  disabled?: boolean;
  onOpen?: () => void;
  onChange: (closesAt?: string, votingDurationMinutes?: number) => void;
}) {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const { onLayout, availableWidth, textWidth } = useContentWidth();
  // Reserve room for the time and confirmation below the full iOS calendar.
  const showCalendar = availableWidth >= 322 && height >= 960;
  const [mode, setMode] = useState<(typeof modes)[number]['key']>();
  const [duration, setDuration] = useState({ days: '', hours: '', minutes: '' });
  const [pickedDate, setPickedDate] = useState(() => new Date());
  const [webInput, setWebInput] = useState('');
  const [pickerError, setPickerError] = useState<string>();
  const closingDate = Platform.OS === 'web' ? parseLocalDateTime(webInput) : pickedDate;
  const summary = deadlineLabel(value, durationMinutes);
  const timer = votingDurationFromParts(Number(duration.days), Number(duration.hours), Number(duration.minutes));

  function chooseDuration(totalMinutes: number) {
    const { days, hours, minutes } = splitVotingDuration(totalMinutes);
    setDuration({ days: String(days), hours: String(hours), minutes: String(minutes) });
    setPickerError(undefined);
  }

  function addDuration(minutes: number) {
    const empty = units.every(unit => Number(duration[unit]) === 0);
    const current = empty ? 0 : timer;
    const next = current === undefined ? undefined : current + minutes;
    if (!isVotingDurationMinutes(next)) {
      setPickerError(timerRangeMessage);
      return;
    }
    chooseDuration(next);
  }

  function chooseClosingTime(date: Date) {
    setPickedDate(date);
    setWebInput(localDateTimeValue(date));
    setPickerError(undefined);
  }

  function open() {
    onOpen?.();
    chooseClosingTime(value && !deadlineIssue(value) ? new Date(value) : futureDeadlineMinute(defaultVotingDurationMinutes));
    chooseDuration(durationMinutes ?? 0);
    setMode(value ? 'date' : 'timer');
  }

  const keepDefault = !value && durationMinutes == null && units.every(unit => Number(duration[unit]) === 0);

  function save() {
    if (disabled) return;
    if (mode === 'timer') {
      if (keepDefault) { setMode(undefined); return; }
      if (timer === undefined) {
        setPickerError(timerRangeMessage);
        return;
      }
      onChange(undefined, timer === defaultVotingDurationMinutes ? undefined : timer);
    } else {
      if (!closingDate) {
        setPickerError('Choose a valid local date and time.');
        return;
      }
      const closesAt = closingDate.toISOString();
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

  const confirmation = mode === 'timer'
    ? keepDefault ? 'Keep ' + durationLabel() : timer ? 'Set timer · ' + units.filter(unit => Number(duration[unit])).map(unit => Number(duration[unit]) + unit[0]).join(' ') : 'Set timer'
    : closingDate ? 'Set closing time · ' + formatDate.format(closingDate) + ' ' + formatTime.format(closingDate) : 'Set closing time';
  const shortcutRows = mode === 'timer' ? timerShortcutRows : dateShortcutRows;
  const rows = textWidth >= 320 ? [shortcutRows.flat()] : shortcutRows;
  const shortcuts = <View>
    {rows.map(row => <ButtonRow key={row[0].minutes} minButtonWidth={72}>
      {row.map(({ label, minutes }) => <Button key={minutes} compact variant="secondary" disabled={disabled}
        label={mode === 'timer' ? `+${label}` : label}
        accessibilityLabel={mode === 'timer' ? `Add ${label}` : `Set closing time ${label} from now`}
        onPress={() => mode === 'timer' ? addDuration(minutes) : chooseClosingTime(futureDeadlineMinute(minutes))} />)}
    </ButtonRow>)}
  </View>;

  return <View style={styles.field}>
    <Button label={value ? `Closes ${summary}` : `Closes in ${durationLabel(durationMinutes)}`} accessibilityLabel={`Voting closes, ${summary}`} icon="time-outline"
      variant="ghost" disabled={disabled} onPress={open} />
    {error && <FieldError message={error} />}
    {mode && <Dialog title="Voting closes" onClose={() => setMode(undefined)}>
      <View style={styles.picker} onLayout={onLayout}>
        <Segments options={modes} value={mode} disabled={disabled} onChange={(option) => {
          setMode(option);
          setPickerError(undefined);
        }} />
        {mode === 'timer' ? <>
          <Text style={styles.hint}>{keepDefault ? 'Voting closes ' + deadlineLabel() + '. Add time below to set a different timer.' : 'The timer starts when the round is published.'}</Text>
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
          <FormSection><FormField label="Add time" spaceAfter={false}>{shortcuts}</FormField></FormSection>
        </> : <>
          <FormField label="From now" spaceAfter={false}>{shortcuts}</FormField>
          <FormSection>{Platform.OS === 'ios' ? <DateTimePicker accessibilityLabel="Local closing date and time"
            mode="datetime" display={showCalendar ? 'inline' : 'spinner'} minimumDate={futureDeadlineMinute()}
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
              <WebDeadlineInput value={webInput} disabled={disabled} onChange={next => {
                setWebInput(next);
                setPickerError(undefined);
              }} />
            </FormField>}</FormSection>
        </>}
        {pickerError && <FieldError message={pickerError} />}
        <ActionFooter><Button label={confirmation} onPress={save} disabled={disabled} /></ActionFooter>
      </View>
    </Dialog>}
  </View>;
}

function WebDeadlineInput({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const colors = useColors();
  const style = {
    borderRadius: radius.control, minHeight: 48, minWidth: 0, paddingInline: spacing.sm, font: 'inherit',
    colorScheme: useColorScheme() ?? 'light', backgroundColor: colors.paper, color: colors.ink, border: `1px solid ${colors.line}`,
  };
  return <input type="datetime-local" aria-label="Local date and time" value={value} disabled={disabled}
    min={localDateTimeValue(futureDeadlineMinute())} step={60} onChange={event => onChange(event.currentTarget.value)} style={style} />;
}

const useStyles = themedStyles(colors => ({
  field: { gap: spacing.xs },
  picker: { gap: spacing.md },
  hint: { ...typography.caption, color: colors.muted },
  units: { flexDirection: 'row', gap: spacing.sm },
  stackedUnits: { flexDirection: 'column' },
  unit: { flex: 1, minWidth: 0 },
  dateFields: { gap: spacing.sm },
}));
