import { type ComponentRef, type ReactElement, type ReactNode, type Ref, type RefObject, useImperativeHandle, useRef, useState } from 'react';
import { AccessibilityInfo, type FlatList, Keyboard, type LayoutChangeEvent, Platform, type Pressable, Text, type TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import ReorderableList, { reorderItems, useReorderableDrag } from 'react-native-reorderable-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ActionFooter, Button, Dialog, FieldError, FormField, IconButton, Input, KeyboardLayout,
  useFooterLayout,
} from '@/design-system/ui';
import type { Question } from '@/api';
import { appendPendingQuestion, maxQuestionLength, maxQuestions, pendingQuestionError, questionCountError, type QuestionDraft } from '@/features/rounds/question-draft';
import { themedStyles, spacing, typography } from '@/design-system/tokens';

export type QuestionEditorFocus = { focusInvalid: () => void; revealHeader: () => void; revealFooter: () => void };

type Props = {
  ref?: Ref<QuestionEditorFocus>;
  showErrors?: boolean;
  draft: QuestionDraft;
  disabled?: boolean;
  scrollEnabled?: boolean;
  onChange: (change: Partial<QuestionDraft>) => void;
  header: ReactElement;
  onQuestionFocus?: () => void;
  headerInputRefs?: RefObject<ComponentRef<typeof TextInput> | null>[];
  afterQuestions?: ReactNode;
  footer: ReactElement;
  pinFooter?: boolean;
  selectStarter?: boolean;
};

export function QuestionEditor({ ref, showErrors = false, draft, onChange, header, headerInputRefs, onQuestionFocus, afterQuestions, footer, pinFooter, selectStarter, disabled = false, scrollEnabled }: Props) {
  const styles = useStyles();
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout();
  const pinned = pinFooter && !scrollFooter;
  const { top } = useSafeAreaInsets();
  const { questions, pendingPrompt = '' } = draft;
  const pendingError = pendingQuestionError(draft);
  const [pendingSubmitted, setPendingSubmitted] = useState(false);
  const addError = (showErrors ? questionCountError(draft) : undefined) ?? pendingError
    ?? (pendingSubmitted && !pendingPrompt.trim() ? 'Add a question.' : undefined);
  const list = useRef<FlatList<Question>>(null);
  const listHeader = useRef<ComponentRef<typeof View>>(null);
  const viewportHeight = useRef(0);

  const inputs = useRef(new Map<string, ComponentRef<typeof TextInput>>());
  const pendingInput = useRef<ComponentRef<typeof TextInput>>(null);
  const focusOnMount = useRef<string | null>(null);
  const [editingPending, setEditingPending] = useState(Boolean(pendingPrompt));
  useImperativeHandle(ref, () => ({
    revealHeader: () => list.current?.scrollToOffset({ offset: 0, animated: false }),
    revealFooter: () => list.current?.scrollToEnd({ animated: false }),
    focusInvalid() {
      const index = questions.findIndex(q => !q.prompt.trim() || q.prompt.trim().length > maxQuestionLength);
      if (index < 0) {
        list.current?.scrollToEnd({ animated: false });
        pendingInput.current?.focus();
      }
      else {
        list.current?.scrollToIndex({ index, viewPosition: 0.4, animated: false });
        inputs.current.get(questions[index].id)?.focus();
      }
    },
  }));

  function revealFocusedHeaderInput({ nativeEvent: { layout: { height } } }: LayoutChangeEvent) {
    const shrinking = height > 0 && height < viewportHeight.current;
    viewportHeight.current = height;
    if (shrinking) revealHeaderInput();
  }

  function revealHeaderInput() {
    const height = viewportHeight.current;
    const input = headerInputRefs?.find(ref => ref.current?.isFocused())?.current;
    const headerView = listHeader.current;
    if (!height || !input || !headerView) return;
    // Measure against the list header once the keyboard has resized the viewport.
    input.measureLayout(headerView, (_x, y, _width, fieldHeight) => {
      if (viewportHeight.current !== height || !input.isFocused()) return;
      list.current?.scrollToOffset({ offset: Math.max(0, y + fieldHeight + spacing.md - height), animated: true });
    });
  }

  function reorder(from: number, to: number) {
    if (!disabled && from !== to && from >= 0 && from < questions.length && to >= 0 && to < questions.length) {
      onChange({ questions: reorderItems(questions, from, to).map((question, position) => ({ ...question, position })) });
    }
  }

  function addQuestion() {
    if (disabled || questions.length >= maxQuestions) return;
    const id = randomUUID();
    focusOnMount.current = id;
    onChange({ questions: [...questions, { id, prompt: '', position: questions.length }] });
  }

  function finishPending() {
    if (disabled) return;
    if (!pendingPrompt.trim() || pendingError) {
      setPendingSubmitted(true);
      pendingInput.current?.focus();
      return;
    }
    const next = appendPendingQuestion(draft, randomUUID);
    if (next) {
      onChange(next);
      setEditingPending(false);
      setPendingSubmitted(false);
    }
  }

  return (
    <KeyboardLayout keyboardVerticalOffset={headerInputRefs ? top : undefined}>
      <View style={styles.viewport} onLayout={pinFooter ? measureViewport : undefined}>
        <ReorderableList
          ref={list}
          data={questions}
          keyExtractor={(question) => question.id}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          scrollEnabled={scrollEnabled}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
          }}
          onLayout={headerInputRefs ? revealFocusedHeaderInput : undefined}
          ListHeaderComponent={headerInputRefs ? <View ref={listHeader} collapsable={false} onLayout={pinFooter ? revealHeaderInput : undefined}>{header}</View> : header}
          ListHeaderComponentStyle={styles.header}
          ListFooterComponent={<View style={[styles.footer, !pinFooter && Boolean(afterQuestions) && styles.sectionedFooter]}>
            <View style={styles.addControls}>
              {editingPending || pendingPrompt ? <>
                <FormField label="New question" error={addError} spaceAfter={false}>
                  <Input
                    ref={pendingInput} onFocus={onQuestionFocus}
                    accessibilityLabel="New question" invalid={Boolean(addError)} accessibilityHint={addError}
                    editable={!disabled}
                    value={pendingPrompt}
                    onChangeText={(pendingPrompt) => onChange({ pendingPrompt })}
                    onSubmitEditing={finishPending}
                    placeholder="Add a question"
                    maxLength={maxQuestionLength}
                    returnKeyType="done"
                  />
                </FormField>
                <Button label="Add question" icon="add-outline" variant="secondary" onPress={finishPending} disabled={disabled} />
              </> : <>
                <Button label={pinFooter && questions.length ? 'Add another question' : 'Add a question'} icon="add-outline" variant={pinFooter ? 'ghost' : 'secondary'} onPress={addQuestion} disabled={disabled || questions.length >= maxQuestions} />
                {addError && <FieldError message={addError} />}
              </>}
              {!addError && questions.length >= maxQuestions
                ? <Text style={styles.limit}>You can add up to {maxQuestions} questions.</Text> : null}
            </View>
            {afterQuestions && <View style={styles.afterQuestions}>{afterQuestions}</View>}
            {!pinned && <ActionFooter>{footer}</ActionFooter>}
          </View>}
          onReorder={({ from, to }) => reorder(from, to)}
          renderItem={({ item, index }) => (
            <QuestionRow selectStarter={selectStarter} onFocus={onQuestionFocus}
              inputRef={node => {
                if (!node) { inputs.current.delete(item.id); return; }
                inputs.current.set(item.id, node);
                if (focusOnMount.current === item.id) {
                  focusOnMount.current = null;
                  requestAnimationFrame(() => node.focus());
                }
              }}
              showErrors={showErrors}
              disabled={disabled}
              question={item}
              index={index}
              count={questions.length}
              focus={() => inputs.current.get(item.id)?.focus()}
              move={(step) => {
                const next = index + step;
                reorder(index, next);
                requestAnimationFrame(() => list.current?.scrollToIndex({ index: next, viewPosition: 0.5, animated: false }));
              }}
              update={(prompt) => onChange({ questions: questions.map((question) => question.id === item.id ? { ...question, prompt } : question) })}
              remove={() => {
                const remaining = questions.filter((question) => question.id !== item.id);
                onChange({ questions: remaining.map((question, position) => ({ ...question, position })) });
                const next = remaining[Math.min(index, remaining.length - 1)];
                requestAnimationFrame(() => {
                  const input = next && inputs.current.get(next.id);
                  if (input) AccessibilityInfo.sendAccessibilityEvent(input, 'focus');
                });
              }}
            />
          )}
        />
        {pinned && <View onLayout={measureFooter}><ActionFooter pinned>{footer}</ActionFooter></View>}
      </View>
    </KeyboardLayout>
  );
}

function QuestionRow({ selectStarter, inputRef, onFocus, showErrors, question, index, count, focus, move, update, remove, disabled }: {
  disabled: boolean;
  selectStarter?: boolean;
  question: Question;
  inputRef: Ref<ComponentRef<typeof TextInput>>;
  onFocus?: () => void;
  showErrors: boolean;
  index: number;
  count: number;
  focus: () => void;
  move: (step: number) => void;
  update: (prompt: string) => void;
  remove: () => void;
}) {
  const styles = useStyles();
  const drag = useReorderableDrag();
  const label = `Question ${index + 1}`;
  const canReorder = count > 1;
  const length = question.prompt.trim().length;
  const error = showErrors ? (!length ? 'Enter a question.' : length > maxQuestionLength
    ? `Keep this question to ${maxQuestionLength} characters.` : undefined) : undefined;

  const dragHandle = useRef<ComponentRef<typeof Pressable>>(null);
  const afterDismiss = useRef<() => void>(undefined);
  const [dialog, setDialog] = useState<'move' | 'remove'>();
  const confirmingRemoval = dialog === 'remove' && !length;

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
      move(step);
      requestAnimationFrame(focusHandle);
    });
  }

  function keepEditing() {
    dismiss(() => {
      // Android must restore the main window before input focus can open the keyboard.
      if (Platform.OS === 'android') setTimeout(focus, 150);
      else focus();
    });
  }

  function changePrompt(prompt: string) {
    update(prompt);
    if (!selectStarter && length && !prompt.trim()) {
      Keyboard.dismiss();
      setDialog('remove');
    }
  }

  return (
    <>
      <FormField label={label} error={error} spaceAfter={index < count - 1}>
        <View style={styles.inputRow}>
          <Input
            ref={inputRef} selectTextOnFocus={selectStarter} onFocus={onFocus}
            accessibilityLabel={label} accessibilityHint={error} invalid={Boolean(error)}
            value={question.prompt}
            editable={!disabled}
            onChangeText={changePrompt}
            multiline
            scrollEnabled={false}
            style={styles.input}
            placeholder="Question"
            maxLength={maxQuestionLength}
          />
          {canReorder && <IconButton ref={dragHandle} icon="swap-vertical-outline" iconSize={18}
            label={`Reorder question ${index + 1}`} accessibilityHint="Opens move actions. Touch and hold to drag."
            disabled={disabled} onPress={() => setDialog('move')} onLongPress={drag} />}
        </View>
      </FormField>
      <Dialog title={confirmingRemoval ? `Remove question ${index + 1}?` : label}
        message={confirmingRemoval ? undefined : question.prompt}
        visible={(confirmingRemoval || (dialog === 'move' && canReorder)) && !disabled}
        closeLabel={confirmingRemoval ? 'Keep editing' : undefined}
        onClose={confirmingRemoval ? keepEditing : () => dismiss()} onDismiss={completeDismissal}>
        {confirmingRemoval ? <Button label="Remove question" icon="trash-outline" variant="danger" onPress={() => dismiss(remove)} /> : <>
          {index > 0 ? <Button label="Move question up" icon="arrow-up-outline" variant="secondary" onPress={() => moveQuestion(-1)} /> : null}
          {index + 1 < count ? <Button label="Move question down" icon="arrow-down-outline" variant="secondary" onPress={() => moveQuestion(1)} /> : null}
        </>}
      </Dialog>
    </>
  );
}

const useStyles = themedStyles((colors) => ({
  viewport: { flex: 1 },
  content: { paddingBottom: spacing.md },
  header: { paddingBottom: spacing.md },
  inputRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  input: { flex: 1, minWidth: 0, minHeight: 48 },
  limit: { ...typography.caption, color: colors.muted },
  footer: { gap: spacing.sm },
  sectionedFooter: { gap: spacing.md },
  afterQuestions: { gap: spacing.lg },
  addControls: { gap: spacing.xs },
}));
