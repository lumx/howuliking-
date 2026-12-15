import { expect, test } from '@jest/globals';
import { MediaApi, ResponseError, VotingApi } from '@howuliking/api-client';
import { describeApiError } from '@/api-errors';
import { requiresAudienceReview } from '@/features/rounds/round-delivery';
import examples from '../../../scripts/fixtures/round-api.json';
import { scriptedApi } from './scripted-fetch';

const id = '20000000-0000-4000-8000-000000000001';
const ballot = { id, ballotInput: { scores: examples.savedZero.body.scores } };
const ballotPath = ['/v1/rounds', id, 'ballot'].join('/');

test('the generated voting client preserves the saved zero while totals are pending', async () => {
  const api = scriptedApi({ method: 'PUT', path: ballotPath, requestBody: ballot.ballotInput, response: examples.savedZero });
  const result = await new VotingApi(api.configuration).submitBallot(ballot);

  expect(result.scores[0].score).toBe(0);
  expect(result.submittedAt).toEqual(new Date(examples.savedZero.body.submittedAt));
  expect(result.summary.votedCount).toBe(0);
  api.verify();
});

test.each([
  { label: 'busy ballot', response: examples.admissionRefusal, retryAfterSeconds: 1, reserve: false },
  { label: 'changed audience', response: examples.changedAudience, retryAfterSeconds: undefined, reserve: true },
])('$label is a confirmed rejection with its own recovery policy', async ({ response, retryAfterSeconds, reserve }) => {
  const api = scriptedApi({ method: reserve ? 'POST' : 'PUT',
    path: reserve ? '/v1/media/uploads' : ballotPath, response });
  const request = reserve ? new MediaApi(api.configuration).reserveMediaUpload({
    idempotencyKey: id,
    mediaUploadInput: {
      kind: 'ROUND', detail: { byteLength: 100, sha256: 'synthetic' },
      thumbnail: { byteLength: 50, sha256: 'synthetic' },
      round: { publishKey: id, title: 'Pizza', audienceConfirmed: true, questions: ['Flavor'],
        recipients: { friendIds: [id], groupIds: [] } },
    },
  }) : new VotingApi(api.configuration).submitBallot(ballot);

  const error = await request.catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(ResponseError);
  const problem = await describeApiError(error, 'Try again.');
  expect(problem).toMatchObject({ status: response.status, code: response.body.code, retryAfterSeconds });
  if (reserve) expect(requiresAudienceReview(problem.code)).toBe(true);
  else expect(problem.message).toMatch(/Try again in 1 second/);
  api.verify();
});
