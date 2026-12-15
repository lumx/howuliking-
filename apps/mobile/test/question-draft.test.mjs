import assert from 'node:assert/strict';
import test from 'node:test';
import { appendPendingQuestion, maxQuestionLength, maxQuestions, questionDraftError } from '../src/features/rounds/question-draft.ts';

const question = (prompt, position) => ({ id: `q-${prompt}`, prompt, position });
const createId = () => 'pending';

test('an empty or whitespace-only draft needs a first question', () => {
  assert.equal(questionDraftError({ questions: [] }), 'Add a question.');
  assert.equal(questionDraftError({ questions: [], pendingPrompt: '  ' }), 'Add a question.');
});

test('a typed question can be the first question saved', () => {
  const draft = { questions: [], pendingPrompt: '  Would you try it again?  ' };
  assert.equal(questionDraftError(draft), undefined);
  assert.deepEqual(appendPendingQuestion(draft, createId), {
    questions: [{ id: 'pending', prompt: 'Would you try it again?', position: 0 }],
    pendingPrompt: undefined,
  });
});

test('finishing a draft appends the typed question after reordered questions only once', () => {
  const questions = [question('Creativity', 0), question('Overall', 1)];
  const pendingPrompt = 'Presentation';
  const committed = appendPendingQuestion({ questions, pendingPrompt }, createId);
  assert.deepEqual(committed.questions, [...questions, { id: 'pending', prompt: pendingPrompt, position: 2 }]);
  assert.strictEqual(appendPendingQuestion(committed, createId).questions, committed.questions);
  assert.strictEqual(appendPendingQuestion({ questions, pendingPrompt: ' \n ' }, createId).questions, questions);
});

test('the final allowed question fits and the next one stays in the add field', () => {
  const questions = Array.from({ length: maxQuestions - 1 }, (_, position) => question(`Question ${position + 1}`, position));
  const committed = appendPendingQuestion({ questions, pendingPrompt: 'Last question' }, createId);
  assert.equal(committed.questions.length, maxQuestions);
  assert.equal(committed.questions.at(-1).position, maxQuestions - 1);
  const full = { ...committed, pendingPrompt: 'One more' };
  assert.match(questionDraftError(full), /Remove a question/);
  assert.equal(appendPendingQuestion(full, createId), undefined);
  assert.equal(full.pendingPrompt, 'One more');
});

test('questions must be filled in and respect the length limit', () => {
  const pendingPrompt = 'a'.repeat(maxQuestionLength);
  assert.equal(questionDraftError({ questions: [question(' ', 0)], pendingPrompt }), 'Fill in each question or remove the empty ones.');
  assert.equal(questionDraftError({ questions: [], pendingPrompt }), undefined);
  const tooLong = { questions: [], pendingPrompt: pendingPrompt + 'b' };
  assert.match(questionDraftError(tooLong), new RegExp(String(maxQuestionLength)));
  assert.equal(appendPendingQuestion(tooLong, createId), undefined);
});
