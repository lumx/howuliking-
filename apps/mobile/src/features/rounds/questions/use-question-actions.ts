import { type ComponentRef, type RefObject, useLayoutEffect, useMemo, useRef } from 'react';
import { AccessibilityInfo, type FlatList, type TextInput } from 'react-native';
import { reorderItems } from 'react-native-reorderable-list';
import type { Question } from '@/api';
import type { QuestionDraft } from '../question-draft';

export function useQuestionActions(questions: Question[], disabled: boolean, onChange: (change: Partial<QuestionDraft>) => void,
  inputs: RefObject<Map<string, ComponentRef<typeof TextInput>>>, focusOnMountRef: RefObject<string | null>,
  list: RefObject<FlatList<Question> | null>) {
  // Stable row handlers must still see edits made in other rows.
  const latest = useRef(questions);
  useLayoutEffect(() => { latest.current = questions; }, [questions]);
  return useMemo(() => {
    function reorder(from: number, to: number) {
      const questions = latest.current;
      if (disabled || from === to || from < 0 || to < 0 || from >= questions.length || to >= questions.length) return;
      onChange({ questions: reorderItems(questions, from, to).map((question, position) => ({ ...question, position })) });
    }
    return {
      reorder,
      register(id: string, node: ComponentRef<typeof TextInput> | null) {
        if (!node) { inputs.current.delete(id); return; }
        inputs.current.set(id, node);
        if (focusOnMountRef.current === id) {
          focusOnMountRef.current = null;
          requestAnimationFrame(() => { if (inputs.current.get(id) === node) node.focus(); });
        }
      },
      focus: (id: string) => inputs.current.get(id)?.focus(),
      move(from: number, to: number) {
        reorder(from, to);
        requestAnimationFrame(() => list.current?.scrollToIndex({ index: to, viewPosition: 0.5, animated: false }));
      },
      update(id: string, prompt: string) {
        onChange({ questions: latest.current.map(question => question.id === id ? { ...question, prompt } : question) });
      },
      remove(index: number) {
        const remaining = latest.current.filter((_, position) => position !== index);
        onChange({ questions: remaining.map((question, position) => ({ ...question, position })) });
        const next = remaining[Math.min(index, remaining.length - 1)];
        requestAnimationFrame(() => {
          const input = next && inputs.current.get(next.id);
          if (input) AccessibilityInfo.sendAccessibilityEvent(input, 'focus');
        });
      },
    };
  }, [disabled, focusOnMountRef, inputs, list, onChange]);
}

export type QuestionActions = ReturnType<typeof useQuestionActions>;
