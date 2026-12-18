import { expect, test } from '@jest/globals';
import { PeopleApi } from '@howuliking/api-client';
import { scriptedApi } from './scripted-fetch';

const sender = { id: '20000000-0000-4000-8000-000000000001', username: 'river', displayName: 'River' };

test.each([true, false, undefined])('the generated friend-link client reads acceptance value %s', async accepted => {
  const token = 'synthetic-link';
  const body = accepted === undefined ? sender : { ...sender, accepted };
  const api = scriptedApi({ method: 'GET', path: `/v1/friend-links/${token}`, response: { status: 200, body } });
  expect(await new PeopleApi(api.configuration).getFriendLink({ token })).toEqual({ ...sender, accepted });
  api.verify();
});
