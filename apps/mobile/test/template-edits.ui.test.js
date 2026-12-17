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

jest.doMock('@/use-directory', () => ({}));
jest.doMock('@/features/templates/phone-templates', () => ({}));
jest.doMock('@/features/templates/save-template', () => ({}));
const { libraryActions } = require('../src/features/templates/library/library-actions');

test('stale withdrawal reloads the template and waits for an explicit retry at the new revision', async () => {
  const path = `/v2/templates/${id}/visibility`;
  const latest = { id, editRevision: 5, name: 'Updated', questions: ['Music'], builtIn: false, shareId: id };
  const api = scriptedApi({
    method: 'PUT', path, requestBody: { visibility: 'PRIVATE', expectedRevision: 3 },
    response: { status: 409, body: { code: 'TEMPLATE_CHANGED' } },
  }, {
    method: 'GET', path: `/v1/templates/${id}`, response: { status: 200, body: latest },
  }, {
    method: 'PUT', path, requestBody: { visibility: 'PRIVATE', expectedRevision: 5 },
    response: { status: 200, body: { ...latest, shareId: null, editRevision: 6 } },
  });
  configuration = api.configuration;
  const page = { replace: jest.fn(), refresh: jest.fn() };
  const setError = jest.fn();
  const { manage } = libraryActions({ sessionId: 'session', capture: () => () => true, busy: { current: false },
    setSaving: jest.fn(), setNotice: jest.fn(), setError, page });
  await manage({ id, editRevision: 3 }, 'unpublish');
  expect(page.replace).toHaveBeenCalledWith(expect.objectContaining(latest));
  expect(setError).toHaveBeenLastCalledWith(expect.stringContaining('Unpublish again'));
  expect(page.refresh).not.toHaveBeenCalled();
  await manage(page.replace.mock.calls[0][0], 'unpublish');
  expect(page.refresh).toHaveBeenCalledTimes(1);
  api.verify();
});
