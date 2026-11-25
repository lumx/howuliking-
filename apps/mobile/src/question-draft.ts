import type { Question } from '@/api';

export type QuestionDraft = { questions: Question[]; pendingPrompt?: string };

export const maxQuestions = 10;
export const maxQuestionLength = 120;

export function pendingQuestionError({ questions, pendingPrompt }: QuestionDraft) {
  const prompt = pendingPrompt?.trim();
  if (!prompt) return;
  if (questions.length >= maxQuestions) return `Remove a question before adding another. The limit is ${maxQuestions}.`;
  if (prompt.length > maxQuestionLength) return `Keep each question to ${maxQuestionLength} characters.`;
}

export function questionDraftError(draft: QuestionDraft) {
  const { questions, pendingPrompt } = draft;
  if (questions.length > maxQuestions) return `Use up to ${maxQuestions} questions.`;
  if (!questions.length && !pendingPrompt?.trim()) return 'Add a question.';
  if (questions.some(({ prompt }) => !prompt.trim())) return 'Fill in each question or remove the empty ones.';
  if (questions.some(({ prompt }) => prompt.trim().length > maxQuestionLength)) {
    return `Keep each question to ${maxQuestionLength} characters.`;
  }
  return pendingQuestionError(draft);
}

export function appendPendingQuestion(draft: QuestionDraft, createId: () => string) {
  if (pendingQuestionError(draft)) return;
  const { questions, pendingPrompt } = draft;
  const prompt = pendingPrompt?.trim();
  return {
    questions: prompt ? [...questions, { id: createId(), prompt, position: questions.length }] : questions,
    pendingPrompt: undefined,
  };
}
