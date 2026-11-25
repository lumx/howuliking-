import { type ComponentRef, type ReactElement, useRef, useState } from 'react';
import { AccessibilityInfo, type FlatList, Pressable, type StyleProp, Text, View, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import ReorderableList, { reorderItems, useReorderableDrag } from 'react-native-reorderable-list';
import { Button, Input, KeyboardLayout, Notice } from '@/components/ui';
import { Dialog } from '@/components/dialog';
import type { Question } from '@/api';
import { appendPendingQuestion, maxQuestionLength, maxQuestions, pendingQuestionError, type QuestionDraft } from '@/question-draft';
import { themedStyles, useColors, spacing, typography } from '@/theme';

type Props = {
  draft: QuestionDraft;
  disabled?: boolean;
  onChange: (change: Partial<QuestionDraft>) => void;
  header: ReactElement;
  footer: ReactElement;
  contentStyle: StyleProp<ViewStyle>;
};

export function QuestionEditor({ draft, onChange, header, footer, contentStyle, disabled = false }: Props) {
  const styles = useStyles();
  const { questions, pendingPrompt = '' } = draft;
  const pendingError = pendingQuestionError(draft);
  const list = useRef<FlatList<Question>>(null);

  function reorder(from: number, to: number) {
    if (!disabled && from !== to && to >= 0 && to < questions.length) {
      onChange({ questions: reorderItems(questions, from, to).map((question, position) => ({ ...question, position })) });
    }
  }

  function add() {
    if (disabled || !pendingPrompt.trim()) return;
    const next = appendPendingQuestion(draft, randomUUID);
    if (next) onChange(next);
  }

  return (
    <KeyboardLayout>
      <ReorderableList
        ref={list}
        data={questions}
        keyExtractor={(question) => question.id}
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
        }}
        ListHeaderComponent={header}
        ListFooterComponent={<>
          {questions.length < maxQuestions || pendingPrompt ? (
            <View style={styles.addRow}>
              <Input
                accessibilityLabel="New question"
                editable={!disabled}
                value={pendingPrompt}
                onChangeText={(pendingPrompt) => onChange({ pendingPrompt })}
                onSubmitEditing={add}
                style={styles.addInput}
                placeholder="Add a question"
                maxLength={maxQuestionLength}
                returnKeyType="done"
              />
              <Button label="Add question" icon="add-outline" variant="secondary" onPress={add}
                disabled={disabled || !pendingPrompt.trim() || Boolean(pendingError)} />
            </View>
          ) : null}
          {pendingError ? <Notice message={pendingError} /> : null}
          {footer}
        </>}
        onReorder={({ from, to }) => reorder(from, to)}
        renderItem={({ item, index }) => (
          <QuestionRow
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

function QuestionRow({ question, index, count, move, reveal, update, remove, disabled }: {
  disabled: boolean;
  question: Question;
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
    <View style={styles.row}>
      <Input
        accessibilityLabel={`Question ${index + 1}`}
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
        <Ionicons accessible={false} name="ellipsis-horizontal" size={22} color={colors.ink} />
      </Pressable>}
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
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'flex-start', borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.canvas },
  handle: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 48, borderWidth: 0, backgroundColor: 'transparent', paddingHorizontal: 0, paddingVertical: spacing.sm, ...typography.body },
  prompt: { ...typography.body, color: colors.ink, marginBottom: spacing.sm },
  addRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center', marginVertical: spacing.sm },
  addInput: { flex: 1, minWidth: 144, minHeight: 48 },
}));
