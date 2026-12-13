import assert from 'node:assert/strict';

import { act } from 'react';
import { mountProvider } from './mount-provider';

jest.doMock("react-native", () => ({ Linking: {}, View: ({children}) => children }));
jest.doMock("@/api", () => ({ apiBaseUrl: "" }));
jest.doMock("@/api-errors", () => ({ describeApiError: () => ({}), writeOutcomeUncertain: () => true }));
jest.doMock("@/report-submission", () => ({ submitSafetyReport: (...args) => fixture.send(...args) }));
jest.doMock("@/state", () => ({ useSession: () => ({ user: {id: "viewer"}, sessionId: "session" }) }));
jest.doMock("../src/components/dialog", () => ({ Dialog: ({children}) => children }));
jest.doMock("../src/components/action-row", () => ({ ChoiceRow: props => { fixture.options.set(props.label, props); return null; } }));
jest.doMock("../src/components/ui", () => {
  const Notice = () => null, ActionFooter = ({children}) => children, RowGroup = ActionFooter;
  return { Button: props => { fixture.button = props; return null; }, TextField: props => { fixture.field = props; return null; }, Notice, ActionFooter, RowGroup, FormSection: ActionFooter };
});

const { SafetyReportDialog } = require('../src/components/safety-report-dialog.tsx');

test('template and photo reports preserve their specific surface and optional details', async () => {
  for (const [type, targetType, note, expected] of [
    ['TEMPLATE', 'TEMPLATE', '', ''],
    ['TEMPLATE', 'TEMPLATE', '  Question two includes my name  ', 'Question two includes my name'],
    ['PHOTO', 'PHOTO', '', 'Round photo'],
    ['PHOTO', 'PHOTO', 'Shared without permission', 'Round photo: Shared without permission'],
  ]) {
    const calls = [];
    const fixture = globalThis.fixture = { send: (...args) => calls.push(args), options: new Map() };
    let sent = false;
    const screen = await mountProvider(SafetyReportDialog, () => null, {
      type, target: 'item', onSent() { sent = true; }, onClose() {},
    });
    try {
      assert.equal(fixture.field.maxLength + (type === 'PHOTO' ? 'Round photo: '.length : 0), 400);
      assert.equal(fixture.button.disabled, true);
      const option = type === 'PHOTO' ? 'Photo shared without permission' : 'Other';
      await act(async () => fixture.options.get(option).onPress());
      await act(async () => fixture.field.onChangeText(note));
      assert.equal(fixture.button.disabled, false);
      await act(async () => fixture.button.onPress());
      const category = type === 'PHOTO' ? 'PHOTO_WITHOUT_PERMISSION' : 'OTHER';
      assert.deepEqual(calls, [['viewer', 'session', targetType, 'item', expected, category]]);
      assert.equal(sent, true);
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

test('one categorized report can be sent without entering any text', async () => {
  const calls = [];
  const fixture = globalThis.fixture = { send: (...args) => calls.push(args), options: new Map() };
  const screen = await mountProvider(SafetyReportDialog, () => null, {
    type: 'ACCOUNT', target: 'account', onClose() {}, onSent() {},
  });
  try {
    assert.equal(fixture.button.disabled, true);
    await act(async () => fixture.button.onPress());
    assert.deepEqual(calls, []);
    const threat = 'Threat or immediate safety concern';
    await act(async () => fixture.options.get(threat).onPress());
    assert.equal(fixture.options.get(threat).checked, true);
    await act(async () => fixture.button.onPress());
    assert.deepEqual(calls, [['viewer', 'session', 'ACCOUNT', 'account', '', 'SAFETY_THREAT']]);
  } finally { await screen.close(); delete globalThis.fixture; }
});

test('child safety uses the urgent queue and keeps the photo context when the reason changes', async () => {
  const calls = [];
  const fixture = globalThis.fixture = { send: (...args) => calls.push(args), options: new Map() };
  const screen = await mountProvider(SafetyReportDialog, () => null, {
    type: 'PHOTO', target: 'photo', onClose() {}, onSent() {},
  });
  try {
    await act(async () => fixture.options.get('Threat or immediate safety concern').onPress());
    await act(async () => fixture.field.onChangeText('x'.repeat(fixture.field.maxLength)));
    await act(async () => fixture.options.get('Child safety concern').onPress());
    assert.equal(fixture.options.get('Threat or immediate safety concern').checked, false);
    assert.equal(fixture.button.disabled, true);
    assert.match(fixture.field.error, /Shorten/);
    await act(async () => fixture.field.onChangeText(''));
    await act(async () => fixture.button.onPress());
    assert.deepEqual(calls, [['viewer', 'session', 'PHOTO', 'photo', 'Child safety concern · Round photo', 'SAFETY_THREAT']]);
  } finally { await screen.close(); delete globalThis.fixture; }
});
