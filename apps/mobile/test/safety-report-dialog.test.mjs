import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { mountProvider, registerProvider } from './provider-fixture.mjs';

registerProvider('safety-report-dialog.tsx', {
  'react-native': 'export const Linking = {};',
  '@/api': 'export const apiBaseUrl = "";',
  '@/api-errors': 'export const describeApiError = () => ({}), writeOutcomeUncertain = () => true;',
  '@/report-submission': 'export const submitSafetyReport = (...args) => fixture.send(...args);',
  '@/state': 'export const useSession = () => ({ user: {id: "viewer"}, sessionId: "session" });',
  './dialog': 'export const Dialog = ({children}) => children;',
  './ui': `export const Button = props => { fixture.button = props; return null; };
    export const TextField = props => { fixture.field = props; return null; };
    export const Notice = () => null, ActionFooter = ({children}) => children;`,
});

const { SafetyReportDialog } = await import('../src/components/safety-report-dialog.tsx');

test('template and photo reports send optional details to the existing moderation target', async () => {
  for (const [type, targetType, note, expected] of [
    ['TEMPLATE', 'TEMPLATE', '', 'Inappropriate or unwanted template'],
    ['TEMPLATE', 'TEMPLATE', '  Question two includes my name  ', 'Question two includes my name'],
    ['PHOTO', 'ROUND', '', 'Round photo'],
    ['PHOTO', 'ROUND', 'Shared without permission', 'Round photo: Shared without permission'],
  ]) {
    const calls = [];
    const fixture = globalThis.fixture = { send: (...args) => calls.push(args) };
    let sent = false;
    const screen = await mountProvider(SafetyReportDialog, () => null, {
      type, target: 'item', onSent() { sent = true; }, onClose() {},
    });
    try {
      assert.equal(fixture.field.maxLength + (type === 'PHOTO' ? 'Round photo: '.length : 0), 400);
      await act(async () => fixture.field.onChangeText(note));
      assert.equal(fixture.button.disabled, false);
      await act(async () => fixture.button.onPress());
      assert.deepEqual(calls, [['viewer', 'session', targetType, 'item', expected]]);
      assert.equal(sent, true);
    } finally {
      await screen.close();
      delete globalThis.fixture;
    }
  }
});

test('sending a report with required details empty reveals the inline error', async () => {
  const calls = [];
  globalThis.fixture = { send: (...args) => calls.push(args) };
  const screen = await mountProvider(SafetyReportDialog, () => null, {
    type: 'ACCOUNT', target: 'account', onClose() {}, onSent() {},
  });
  try {
    assert.equal(fixture.button.disabled, false);
    await act(async () => fixture.button.onPress());
    assert.equal(fixture.field.error, 'Tell us what happened.');
    assert.deepEqual(calls, []);
    await act(async () => fixture.field.onChangeText('Harassment'));
    assert.equal(fixture.field.error, undefined);
    await act(async () => fixture.button.onPress());
    assert.equal(calls.length, 1);
  } finally { await screen.close(); delete globalThis.fixture; }
});
