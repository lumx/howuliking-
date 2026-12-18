import { type ComponentRef, type ReactElement, type ReactNode, type Ref, type RefObject, useImperativeHandle, useRef, useState } from 'react';
import { type FlatList, type LayoutChangeEvent, Text, type TextInput, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import ReorderableList from 'react-native-reorderable-list';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ActionFooter, Button, FieldError, FormField, Input, KeyboardLayout,
  useFooterLayout,
} from '@/design-system/ui';
import type { Question } from '@/api';
import { appendPendingQuestion, maxQuestionLength, maxQuestions, pendingQuestionError, questionCountError, type QuestionDraft } from '@/features/rounds/question-draft';
import { themedStyles, spacing, typography } from '@/design-system/tokens';
import { QuestionRow } from './questions/question-row';
import { useQuestionActions } from './questions/use-question-actions';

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
  footerFieldRef?: RefObject<ComponentRef<typeof View> | null>;
  footerInputRef?: RefObject<ComponentRef<typeof TextInput> | null>;
  headerInputRefs?: RefObject<ComponentRef<typeof TextInput> | null>[];
  afterQuestions?: ReactNode;
  footer?: ReactElement;
  pinFooter?: boolean;
  templateMode?: boolean;
  selectStarter?: boolean;
};

export function QuestionEditor({ ref, showErrors = false, draft, onChange, header, headerInputRefs, footerInputRef, footerFieldRef, onQuestionFocus, afterQuestions, footer, pinFooter, templateMode, selectStarter, disabled = false, scrollEnabled }: Props) {
  const styles = useStyles();
  const { scrollFooter, measureViewport, measureFooter } = useFooterLayout(templateMode ? { minimumContentHeight: 240 } : undefined);
  const pinned = pinFooter && !scrollFooter;
  const { top } = useSafeAreaInsets();
  const { questions, pendingPrompt = '' } = draft;
  const pendingError = pendingQuestionError(draft);
  const [pendingSubmitted, setPendingSubmitted] = useState(false);
  const addError = (showErrors ? questionCountError(draft) : undefined) ?? pendingError
    ?? (pendingSubmitted && !pendingPrompt.trim() ? 'Add a question.' : undefined);
  const list = useRef<FlatList<Question>>(null);
  const listHeader = useRef<ComponentRef<typeof View>>(null);
  const listFooter = useRef<ComponentRef<typeof View>>(null);
  const contentHeight = useRef(0);
  const viewportHeight = useRef(0);

  const inputs = useRef(new Map<string, ComponentRef<typeof TextInput>>());
  const pendingInput = useRef<ComponentRef<typeof TextInput>>(null);
  const focusOnMountRef = useRef<string | null>(null);
  const [editingPending, setEditingPending] = useState(Boolean(pendingPrompt));
  useImperativeHandle(ref, () => ({
    revealHeader: () => {
      list.current?.scrollToOffset({ offset: 0, animated: false });
      if (templateMode) requestAnimationFrame(revealHeaderInput);
    },
    revealFooter: () => list.current?.scrollToEnd({ animated: false }),
    focusInvalid() {
      const index = questions.findIndex(q => !q.prompt.trim() || q.prompt.trim().length > maxQuestionLength);
      if (index < 0) {
        if (templateMode && !questions.length) {
          list.current?.scrollToOffset({ offset: 0, animated: false });
          addQuestion();
          return;
        }
        list.current?.scrollToEnd({ animated: false });
        pendingInput.current?.focus();
      }
      else {
        list.current?.scrollToIndex({ index, viewPosition: 0.4, animated: false });
        const id = questions[index].id;
        const input = inputs.current.get(id);
        if (input) input.focus();
        else focusOnMountRef.current = id;
      }
    },
  }));

  function revealFocusedHeaderInput({ nativeEvent: { layout: { height } } }: LayoutChangeEvent) {
    const shrinking = height > 0 && height < viewportHeight.current;
    viewportHeight.current = height;
    if (shrinking) {
      revealHeaderInput();
      const input = footerInputRef?.current;
      const footerView = listFooter.current;
      const field = footerFieldRef?.current;
      if (input?.isFocused() && footerView && field) {
        footerView.measure((_x, _y, _width, footerHeight) => {
          if (viewportHeight.current !== height || !input.isFocused()) return;
          field.measureLayout(footerView, (_left, top, _w, fieldHeight) => {
            if (viewportHeight.current !== height || !input.isFocused()) return;
            const bottom = contentHeight.current - spacing.md - footerHeight + top + fieldHeight;
            list.current?.scrollToOffset({ animated: false, offset: Math.max(0, bottom + spacing.md - height) });
          });
        });
      }
    }
  }

  function revealHeaderInput() {
    const height = viewportHeight.current;
    const input = headerInputRefs?.find(ref => ref.current?.isFocused())?.current;
    const headerView = listHeader.current;
    if (!height || !input || !headerView) return;
    // Measure against the list header once the keyboard has resized the viewport.
    input.measureLayout(headerView, (_x, y, _width, fieldHeight) => {
      if (viewportHeight.current !== height || !input.isFocused()) return;
      const offset = templateMode ? y - 2 * spacing.xl : y + fieldHeight + spacing.md - height;
      list.current?.scrollToOffset({ offset: Math.max(0, offset), animated: true });
    });
  }

  const actions = useQuestionActions(questions, disabled, onChange, inputs, focusOnMountRef, list);

  function addQuestion() {
    if (disabled || questions.length >= maxQuestions) return;
    const id = randomUUID();
    focusOnMountRef.current = id;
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
          onContentSizeChange={(_width, height) => { contentHeight.current = height; }}
          onLayout={headerInputRefs ? revealFocusedHeaderInput : undefined}
          ListHeaderComponent={headerInputRefs ? <View ref={listHeader} collapsable={false} onLayout={pinFooter ? revealHeaderInput : undefined}>{header}</View> : header}
          ListHeaderComponentStyle={styles.header}
          ListFooterComponent={<View ref={listFooter} collapsable={false} style={[styles.footer, (!pinFooter || templateMode) && Boolean(afterQuestions) && styles.sectionedFooter]}>
            <View style={[styles.addControls, (!pinFooter || templateMode) && questions.length > 0 && styles.addSpacing]}>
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
                <Button label={pinFooter && questions.length ? 'Add another question' : 'Add a question'} icon="add-outline" variant={pinFooter && !templateMode ? 'ghost' : 'secondary'} onPress={addQuestion} disabled={disabled || questions.length >= maxQuestions} />
                {addError && <FieldError message={addError} />}
              </>}
              {!addError && questions.length >= maxQuestions
                ? <Text style={styles.limit}>You can add up to {maxQuestions} questions.</Text> : null}
            </View>
            {afterQuestions && <View style={styles.afterQuestions}>{afterQuestions}</View>}
            {!pinned && footer && <ActionFooter>{footer}</ActionFooter>}
          </View>}
          onReorder={({ from, to }) => actions.reorder(from, to)}
          renderItem={({ item, index }) => (
            <QuestionRow templateMode={templateMode} selectStarter={selectStarter} onFocus={onQuestionFocus} actions={actions}
              showErrors={showErrors} disabled={disabled} question={item} index={index} count={questions.length} />
          )}
        />
        {pinned && footer && <View onLayout={measureFooter}><ActionFooter pinned>{footer}</ActionFooter></View>}
      </View>
    </KeyboardLayout>
  );
}

const useStyles = themedStyles((colors) => ({
  viewport: { flex: 1 },
  content: { paddingBottom: spacing.md },
  header: { paddingBottom: spacing.md },
  limit: { ...typography.caption, color: colors.muted },
  footer: { gap: spacing.sm },
  sectionedFooter: { gap: spacing.md },
  afterQuestions: { gap: spacing.lg },
  addSpacing: { marginTop: spacing.sm },
  addControls: { gap: spacing.xs },
}));
