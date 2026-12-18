import { type ComponentRef, memo, useCallback, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, type Pressable, type TextInput, View } from 'react-native';
import { useReorderableDrag } from 'react-native-reorderable-list';
import { Button, Dialog, FormField, IconButton, Input } from '@/design-system/ui';
import { themedStyles, spacing } from '@/design-system/tokens';
import type { Question } from '@/api';
import { maxQuestionLength } from '../question-draft';
import type { QuestionActions } from './use-question-actions';

export const QuestionRow = memo(function QuestionRow({ templateMode, selectStarter, actions, onFocus, showErrors, question, index, count, disabled }: {
  disabled: boolean;
  templateMode?: boolean;
  selectStarter?: boolean;
  question: Question;
  actions: QuestionActions;
  onFocus?: () => void;
  showErrors: boolean;
  index: number;
  count: number;
}) {
  const styles = useStyles();
  const register = useCallback((node: ComponentRef<typeof TextInput> | null) =>
    actions.register(question.id, node), [actions, question.id]);
  const drag = useReorderableDrag();
  const label = `Question ${index + 1}`;
  const canReorder = count > 1;
  const length = question.prompt.trim().length;
  const emptyError = templateMode && canReorder ? 'Enter a question or remove this row.' : 'Enter a question.';
  const error = showErrors ? (!length ? emptyError : length > maxQuestionLength
    ? `Keep this question to ${maxQuestionLength} characters.` : undefined) : undefined;

  const dragHandle = useRef<ComponentRef<typeof Pressable>>(null);
  const afterDismiss = useRef<() => void>(undefined);
  const [dialog, setDialog] = useState<'move' | 'remove'>();
  const confirmingRemoval = dialog === 'remove';

  function focusHandle() {
    const button = dragHandle.current;
    if (button) AccessibilityInfo.sendAccessibilityEvent(button, 'focus');
  }

  function completeDismissal() {
    const next = afterDismiss.current;
    afterDismiss.current = undefined;
    next?.();
  }

  function dismiss(next = focusHandle) {
    afterDismiss.current = next;
    setDialog(undefined);
    if (Platform.OS !== 'ios') requestAnimationFrame(completeDismissal);
  }

  function moveQuestion(step: number) {
    dismiss(() => {
      actions.move(index, index + step);
      requestAnimationFrame(focusHandle);
    });
  }

  function keepEditing() {
    dismiss(() => {
      // Android must restore the main window before input focus can open the keyboard.
      const focus = () => actions.focus(question.id);
      if (Platform.OS === 'android') setTimeout(focus, 150);
      else focus();
    });
  }

  function changePrompt(prompt: string) {
    actions.update(question.id, prompt);
    if (!templateMode && !selectStarter && length && !prompt.trim()) {
      Keyboard.dismiss();
      setDialog('remove');
    }
  }

  return (
    <>
      <FormField label={label} error={error} spaceAfter={index < count - 1}>
        <View style={styles.inputRow}>
          <Input
            ref={register} selectTextOnFocus={selectStarter} onFocus={onFocus}
            accessibilityLabel={label} accessibilityHint={error} invalid={Boolean(error)}
            value={question.prompt}
            editable={!disabled}
            onChangeText={changePrompt}
            multiline
            scrollEnabled={false}
            style={styles.input}
            placeholder={templateMode ? 'e.g. How was the food?' : 'Question'}
            maxLength={maxQuestionLength}
          />
          {canReorder && !length ? <IconButton icon="trash-outline" label={`Remove empty question ${index + 1}`}
            disabled={disabled} onPress={() => { Keyboard.dismiss(); setDialog('remove'); }} />
            : canReorder && <IconButton ref={dragHandle} icon={templateMode ? 'ellipsis-horizontal' : 'swap-vertical-outline'} iconSize={templateMode ? 22 : 18}
            label={templateMode ? `Options for question ${index + 1}` : `Reorder question ${index + 1}`} accessibilityHint="Opens move and remove actions. Touch and hold to drag."
            disabled={disabled} onPress={() => setDialog('move')} onLongPress={drag} />}
        </View>
      </FormField>
      <Dialog title={confirmingRemoval ? `Remove question ${index + 1}?` : label}
        message={length ? question.prompt : undefined}
        visible={(confirmingRemoval || (dialog === 'move' && canReorder)) && !disabled}
        closeLabel={confirmingRemoval ? 'Keep editing' : undefined}
        onClose={confirmingRemoval ? keepEditing : () => dismiss()} onDismiss={completeDismissal}>
        {confirmingRemoval ? <Button label="Remove question" icon="trash-outline" variant="danger" onPress={() => dismiss(() => actions.remove(index))} /> : <>
          {index > 0 ? <Button label="Move question up" icon="arrow-up-outline" variant="secondary" onPress={() => moveQuestion(-1)} /> : null}
          {index + 1 < count ? <Button label="Move question down" icon="arrow-down-outline" variant="secondary" onPress={() => moveQuestion(1)} /> : null}
          <Button label="Remove question…" icon="trash-outline" variant="danger" onPress={() => setDialog('remove')} />
        </>}
      </Dialog>
    </>
  );
});

const useStyles = themedStyles(() => ({
  inputRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  input: { flex: 1, minWidth: 0, minHeight: 48 },
}));
