import { type ReactElement, useState } from 'react';
import { Pressable, type StyleProp, Text, View, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import ReorderableList, { reorderItems, useReorderableDrag } from 'react-native-reorderable-list';
import { Input, KeyboardLayout } from '@/components/ui';
import type { Question } from '@/api';
import { themedStyles, useColors, spacing, typography } from '@/theme';

type Props = {
  value: Question[];
  onChange: (questions: Question[]) => void;
  header: ReactElement;
  footer: ReactElement;
  contentStyle: StyleProp<ViewStyle>;
};
const maxQuestions = 10;
const maxLength = 120;

export function QuestionEditor({ value, onChange, header, footer, contentStyle }: Props) {
  const styles = useStyles();
  const [newQuestion, setNewQuestion] = useState('');

  function reorder(from: number, to: number) {
    if (from !== to && to >= 0 && to < value.length) {
      onChange(reorderItems(value, from, to).map((question, position) => ({ ...question, position })));
    }
  }

  function add() {
    const prompt = newQuestion.trim();
    if (!prompt || value.length >= maxQuestions) return;
    onChange([...value, { id: `q-${Date.now()}`, prompt, position: value.length }]);
    setNewQuestion('');
  }

  return (
    <KeyboardLayout>
      <ReorderableList
        data={value}
        keyExtractor={(question) => question.id}
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        ListFooterComponent={<>
          {value.length < maxQuestions ? (
            <View style={styles.addRow}>
              <Input
                accessibilityLabel="New question"
                value={newQuestion}
                onChangeText={setNewQuestion}
                onSubmitEditing={add}
                style={styles.addInput}
                placeholder="Add a question"
                maxLength={maxLength}
                returnKeyType="done"
              />
              <Pressable onPress={add} accessibilityRole="button" disabled={!newQuestion.trim()}
                  accessibilityState={{ disabled: !newQuestion.trim() }} style={styles.addButton}>
                <Text style={styles.addText}>Add</Text>
              </Pressable>
            </View>
          ) : null}
          {footer}
        </>}
        onReorder={({ from, to }) => reorder(from, to)}
        renderItem={({ item, index }) => (
          <QuestionRow
            question={item}
            index={index}
            count={value.length}
            move={(step) => reorder(index, index + step)}
            update={(prompt) => onChange(value.map((question) => question.id === item.id ? { ...question, prompt } : question))}
            remove={() => onChange(value.filter((question) => question.id !== item.id)
              .map((question, position) => ({ ...question, position })))}
          />
        )}
      />
    </KeyboardLayout>
  );
}

function QuestionRow({ question, index, count, move, update, remove }: {
  question: Question;
  index: number;
  count: number;
  move: (step: number) => void;
  update: (prompt: string) => void;
  remove: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const drag = useReorderableDrag();

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityLabel={`Reorder question ${index + 1}`}
        accessibilityRole="button"
        accessibilityActions={[
          ...(index > 0 ? [{ name: 'decrement', label: 'Move up' }] : []),
          ...(index + 1 < count ? [{ name: 'increment', label: 'Move down' }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          move(nativeEvent.actionName === 'increment' ? 1 : -1);
        }}
        onLongPress={drag}
        style={styles.handle}
        disabled={count === 1}
        accessibilityState={{ disabled: count === 1 }}
      >
        <Ionicons accessible={false} name="reorder-three-outline" size={24} color={colors.muted} />
      </Pressable>
      <Input
        accessibilityLabel={`Question ${index + 1}`}
        value={question.prompt}
        onChangeText={update}
        style={styles.input}
        placeholder="Question"
        maxLength={maxLength}
      />
      <Pressable accessibilityRole="button" accessibilityLabel="Move question up" disabled={index === 0} accessibilityState={{ disabled: index === 0 }}
        onPress={() => move(-1)} style={styles.action}>
        <Ionicons accessible={false} name="arrow-up-outline" size={17} color={index === 0 ? colors.line : colors.ink} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Move question down" disabled={index === count - 1} accessibilityState={{ disabled: index === count - 1 }}
        onPress={() => move(1)} style={styles.action}>
        <Ionicons accessible={false} name="arrow-down-outline" size={17} color={index === count - 1 ? colors.line : colors.ink} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Remove question" disabled={count === 1} accessibilityState={{ disabled: count === 1 }}
        onPress={remove} style={styles.action}>
        <Ionicons accessible={false} name="close-outline" size={20} color={count === 1 ? colors.line : colors.danger} />
      </Pressable>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: colors.line, backgroundColor: colors.paper },
  handle: { width: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 48, borderWidth: 0, paddingHorizontal: spacing.xs, ...typography.body },
  action: { width: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  addRow: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: spacing.md },
  addInput: { flex: 1, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, minHeight: 48, color: colors.ink },
  addButton: { minHeight: 48, paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.coralSoft, justifyContent: 'center' },
  addText: { ...typography.caption, color: colors.coral },
}));
