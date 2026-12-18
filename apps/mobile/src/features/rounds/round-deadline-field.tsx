import { useState } from 'react';
import { Platform, Text, View, useColorScheme, useWindowDimensions } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import {
  deadlineIssue, deadlineLabel, durationLabel, defaultVotingDurationMinutes, futureDeadlineMinute, localDateTimeValue, parseLocalDateTime,
  splitVotingDuration, votingDurationFromParts,
} from '@/features/rounds/round-deadline';
import { radius, spacing, themedStyles, typography, useColors } from '@/design-system/tokens';
import {
  ActionRow, Button, ButtonRow, Dialog, FieldError, FormField, Segments, Input,
  useContentWidth,
} from '@/design-system/ui';

const modes = [{ key: 'timer', label: 'Timer' }, { key: 'date', label: 'Date and time' }] as const;
const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const formatTime = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const units = ['days', 'hours', 'minutes'] as const;
const unitLabels = { days: 'Days', hours: 'Hours', minutes: 'Minutes' };
const presets = [[15, 60], [180, 1440]];
const compactDurations: Record<number, string> = { 15: '15m', 60: '1h', 180: '3h', 1440: '1d', 10080: '7d' };
const dateShortcutRows = [
  [{ label: '15 min', minutes: 15 }, { label: '1 hour', minutes: 60 }],
  [{ label: '1 day', minutes: 24 * 60 }, { label: '7 days', minutes: 7 * 24 * 60 }],
] as const;
const timerRangeMessage = 'Choose 1 minute to 14 days. Use 0–23 hours and 0–59 minutes.';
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
  const inlineUnits = textWidth < 248;
  const showCalendar = availableWidth >= 322 && height >= 960;
  const [mode, setMode] = useState<(typeof modes)[number]['key']>();
  const [custom, setCustom] = useState(false);
  const [preset, setPreset] = useState(defaultVotingDurationMinutes);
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

  function chooseClosingTime(date: Date) {
    setPickedDate(date);
    setWebInput(localDateTimeValue(date));
    setPickerError(undefined);
  }

  function open() {
    onOpen?.();
    chooseClosingTime(value && !deadlineIssue(value) ? new Date(value) : futureDeadlineMinute(defaultVotingDurationMinutes));
    chooseDuration(durationMinutes ?? defaultVotingDurationMinutes);
    setPreset(durationMinutes ?? defaultVotingDurationMinutes);
    setCustom(durationMinutes != null && !presets.flat().includes(durationMinutes));
    setMode(value ? 'date' : 'timer');
  }

  const keepDefault = !value && durationMinutes == null && timer === defaultVotingDurationMinutes;

  function save() {
    if (disabled) return;
    if (mode === 'timer') {
      if (keepDefault) { setMode(undefined); return; }
      if (timer === undefined) {
        setCustom(true);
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
    ? timer ? (textWidth < 170 ? 'Save · ' : 'Save timer · ') + units.filter(unit => Number(duration[unit])).map(unit => Number(duration[unit]) + unit[0]).join(' ') : 'Save timer'
    : 'Set closing time';
  const rows = textWidth >= 320 ? [dateShortcutRows.flat()] : dateShortcutRows;
  const shortcuts = <View>
    {rows.map(row => <ButtonRow key={row[0].minutes} minButtonWidth={56}>
      {row.map(({ label, minutes }) => <Button key={minutes} compact variant="secondary" disabled={disabled}
        label={textWidth < 220 ? compactDurations[minutes] : label}
        accessibilityLabel={`Set closing time ${label} from now`}
        onPress={() => chooseClosingTime(futureDeadlineMinute(minutes))} />)}
    </ButtonRow>)}
  </View>;

  return <View style={styles.field}>
    <ActionRow icon="time-outline" label="Voting deadline" detail={summary} disabled={disabled} onPress={open} />
    {error && <FieldError message={error} />}
    {mode && <Dialog title="Voting deadline" primaryAction={<Button label={confirmation} onPress={save} disabled={disabled} />} onClose={() => setMode(undefined)}>
      <View style={[styles.picker, textWidth < 170 && styles.compactPicker]} onLayout={onLayout}>
        <Segments options={modes} value={mode} disabled={disabled} onChange={(option) => {
          setMode(option);
          setPickerError(undefined);
        }} />
        {mode === 'timer' ? <>
          {!custom && <Text style={styles.hint}>Starts when sent.</Text>}
          {!custom && <View>
            {presets.map(row => <ButtonRow key={row[0]} minButtonWidth={56}>
              {row.map(minutes => <Button key={minutes} compact label={textWidth < 220 ? compactDurations[minutes] : durationLabel(minutes)}
                accessibilityLabel={durationLabel(minutes)} disabled={disabled}
                variant={timer === minutes ? 'primary' : 'secondary'} onPress={() => { setPreset(minutes); chooseDuration(minutes); }} />)}
            </ButtonRow>)}
          </View>}
          <Button label={custom ? 'Back to presets' : 'Custom timer'}
            variant={!custom && !presets.flat().includes(preset) ? 'primary' : 'ghost'} onPress={() => {
            if (custom) chooseDuration(preset);
            setCustom(!custom);
          }} />
          {custom && <>
            <View style={[styles.units, inlineUnits && styles.stackedUnits]}>
              {units.map(unit => <View key={unit} style={inlineUnits ? styles.unitRow : styles.unit}>
                <Text style={styles.unitLabel}>{unitLabels[unit]}</Text>
                <Input style={inlineUnits && styles.unitInput} accessibilityLabel={unitLabels[unit]} value={duration[unit]} placeholder="0" keyboardType="number-pad"
                  maxLength={2} editable={!disabled} selectTextOnFocus onChangeText={(text) => {
                    if (!/^\d{0,2}$/.test(text)) return;
                    setDuration(current => ({ ...current, [unit]: text }));
                    setPickerError(undefined);
                  }} />
              </View>)}
            </View>
            {pickerError && <FieldError message={pickerError} />}
          </>}
        </> : <>
          <View>{Platform.OS === 'ios' ? <DateTimePicker accessibilityLabel="Local closing date and time"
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
            </FormField>}</View>
          <FormField label="From now" spaceAfter={false}>{shortcuts}</FormField>
        </>}
        {mode === 'date' && pickerError && <FieldError message={pickerError} />}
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
  picker: { gap: spacing.md, paddingBottom: spacing.sm },
  compactPicker: { gap: spacing.xs },
  hint: { ...typography.caption, color: colors.muted },
  units: { flexDirection: 'row', gap: spacing.sm },
  stackedUnits: { flexDirection: 'column' },
  unit: { flex: 1, minWidth: 0, gap: spacing.xs },
  unitRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  unitLabel: { ...typography.caption, color: colors.ink, fontWeight: '700', flexShrink: 1 },
  unitInput: { width: '40%', textAlign: 'center' },
  dateFields: { gap: spacing.sm },
}));
