import { scriptedApi } from './scripted-fetch';

const id = '20000000-0000-4000-8000-000000000001';
let configuration;
jest.doMock('@/api', () => ({
  createApiConfiguration: () => configuration,
}));
const { writeInteraction, changeVisibility } = require('../src/features/templates/template-edits');

test('V2 preserves omitted interaction fields and an explicit null rating on the wire', async () => {
  const path = `/v2/public/templates/${id}/interaction`;
  const requests = [{ saved: true }, { favourite: false }, { stars: 4 }, { stars: null }];
  const api = scriptedApi(...requests.map(requestBody => ({
    method: 'PATCH', path, requestBody, response: { status: 204, body: undefined },
  })));
  configuration = api.configuration;
  for (const change of requests) await writeInteraction('session', id, change);
  api.verify();
});

test('V2 withdrawal sends the revision that was shown to the user', async () => {
  const api = scriptedApi({
    method: 'PUT', path: `/v2/templates/${id}/visibility`,
    requestBody: { visibility: 'PRIVATE', expectedRevision: 3 },
    response: { status: 200, body: { id, editRevision: 4, name: 'Test', questions: ['Music'], builtIn: false } },
  });
  configuration = api.configuration;
  expect(() => changeVisibility('session', { id }, 'PRIVATE')).toThrow('Refresh');
  await changeVisibility('session', { id, editRevision: 3 }, 'PRIVATE');
  api.verify();
});
