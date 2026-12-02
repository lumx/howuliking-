import { GalleryIcon } from '@/components/gallery-icon';
import { type ComponentRef, type ReactElement, type Ref, useImperativeHandle, useRef, useState } from 'react';
import { AccessibilityInfo, type FlatList, Pressable, Text, type TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import ReorderableList, { reorderItems, useReorderableDrag } from 'react-native-reorderable-list';
import { ActionFooter, Button, FieldError, FormField, Input, KeyboardLayout } from '@/components/ui';
import { Dialog } from '@/components/dialog';
import type { Question } from '@/api';
import { appendPendingQuestion, maxQuestionLength, maxQuestions, pendingQuestionError, questionCountError, type QuestionDraft } from '@/question-draft';
import { themedStyles, useColors, spacing, typography } from '@/theme';

export type QuestionEditorFocus = { focusInvalid: () => void; revealHeader: () => void };

type Props = {
  ref?: Ref<QuestionEditorFocus>;
  showErrors?: boolean;
  draft: QuestionDraft;
  disabled?: boolean;
  onChange: (change: Partial<QuestionDraft>) => void;
  header: ReactElement;
  beforeAdd?: ReactElement;
  footer: ReactElement;
};

export function QuestionEditor({ ref, showErrors = false, draft, onChange, header, beforeAdd, footer, disabled = false }: Props) {
  const styles = useStyles();
  const { questions, pendingPrompt = '' } = draft;
  const pendingError = pendingQuestionError(draft);
  const [pendingSubmitted, setPendingSubmitted] = useState(false);
  const addError = (showErrors ? questionCountError(draft) : undefined) ?? pendingError
    ?? (pendingSubmitted && !pendingPrompt.trim() ? 'Add a question.' : undefined);
  const list = useRef<FlatList<Question>>(null);

  const inputs = useRef(new Map<string, ComponentRef<typeof TextInput>>());
  const pendingInput = useRef<ComponentRef<typeof TextInput>>(null);
  const focusOnMount = useRef<string | null>(null);
  const [editingPending, setEditingPending] = useState(Boolean(pendingPrompt));
  useImperativeHandle(ref, () => ({
    revealHeader: () => list.current?.scrollToOffset({ offset: 0, animated: false }),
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

  function reorder(from: number, to: number) {
    if (!disabled && from !== to && to >= 0 && to < questions.length) {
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
    <KeyboardLayout>
      <ReorderableList
        ref={list}
        data={questions}
        keyExtractor={(question) => question.id}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
        }}
        ListHeaderComponent={header}
        ListFooterComponent={<View style={styles.footer}>
          <View style={styles.addControls}>
            {beforeAdd}
            {editingPending || pendingPrompt ? <>
              <FormField label="New question" error={addError}>
                <Input
                  ref={pendingInput}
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
              <Button label="Add a question" variant="secondary" onPress={addQuestion} disabled={disabled || questions.length >= maxQuestions} />
              {addError && <FieldError message={addError} />}
            </>}
            {!addError && questions.length >= maxQuestions
              ? <Text style={styles.limit}>You can add up to {maxQuestions} questions.</Text> : null}
          </View>
          <ActionFooter>{footer}</ActionFooter>
        </View>}
        onReorder={({ from, to }) => reorder(from, to)}
        renderItem={({ item, index }) => (
          <QuestionRow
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
            move={(step) => reorder(index, index + step)}
            reveal={() => list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false })}
            update={(prompt) => onChange({ questions: questions.map((question) => question.id === item.id ? { ...question, prompt } : question) })}
            remove={() => onChange({ questions: questions.filter((question) => question.id !== item.id)
              .map((question, position) => ({ ...question, position })) })}
          />
        )}
      />
    </KeyboardLayout>
  );
}

function QuestionRow({ inputRef, showErrors, question, index, count, move, reveal, update, remove, disabled }: {
  disabled: boolean;
  question: Question;
  inputRef: Ref<ComponentRef<typeof TextInput>>;
  showErrors: boolean;
  index: number;
  count: number;
  move: (step: number) => void;
  reveal: () => void;
  update: (prompt: string) => void;
  remove: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const drag = useReorderableDrag();
  const length = question.prompt.trim().length;
  const error = showErrors ? (!length ? 'Enter a question.' : length > maxQuestionLength
    ? `Keep this question to ${maxQuestionLength} characters.` : undefined) : undefined;

  const optionsButton = useRef<ComponentRef<typeof Pressable>>(null);
  const moved = useRef(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  function moveQuestion(step: number) {
    moved.current = true;
    setOptionsOpen(false);
    move(step);
  }

  function focusOptions() {
    if (optionsButton.current) AccessibilityInfo.sendAccessibilityEvent(optionsButton.current, 'focus');
  }

  return (
    <>
      <FormField label={`Question ${index + 1}`} error={error}>
        <View style={styles.row}>
          <Input
            ref={inputRef}
            accessibilityLabel={`Question ${index + 1}`} accessibilityHint={error} invalid={Boolean(error)}
            value={question.prompt}
            editable={!disabled}
            onChangeText={update}
            multiline
            scrollEnabled={false}
            style={styles.input}
            placeholder="Question"
            maxLength={maxQuestionLength}
          />
          {count > 1 && <Pressable
            ref={optionsButton}
            disabled={disabled}
            accessibilityLabel={`Options for question ${index + 1}, ${question.prompt}`}
            accessibilityRole="button"
            accessibilityHint="Move or remove this question."
            onPress={() => {
              moved.current = false;
              setOptionsOpen(true);
            }}
            onLongPress={drag}
            style={styles.handle}
          >
            <GalleryIcon name="ellipsis-horizontal" size={22} color={colors.ink} />
          </Pressable>}
        </View>
      </FormField>
      {count > 1 && <Dialog title={`Question ${index + 1}`} visible={optionsOpen && !disabled} onClose={() => setOptionsOpen(false)}
        onDismiss={() => {
          if (moved.current) {
            reveal();
            requestAnimationFrame(focusOptions);
          } else {
            focusOptions();
          }
        }}>
        <Text style={styles.prompt}>{question.prompt}</Text>
        {index > 0 ? <Button label="Move question up" icon="arrow-up-outline" variant="secondary" onPress={() => moveQuestion(-1)} /> : null}
        {index + 1 < count ? <Button label="Move question down" icon="arrow-down-outline" variant="secondary" onPress={() => moveQuestion(1)} /> : null}
        <Button label="Remove question" variant="danger" onPress={() => {
          setOptionsOpen(false);
          remove();
        }} />
      </Dialog>}
    </>
  );
}

const useStyles = themedStyles((colors) => ({
  content: { paddingBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  handle: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 48 },
  prompt: { ...typography.body, color: colors.ink, marginBottom: spacing.sm },
  limit: { ...typography.caption, color: colors.muted },
  footer: { gap: spacing.sm },
  addControls: { gap: spacing.xs },
}));
