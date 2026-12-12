"""Rules desk recovery regression. Run with xvfb-run when no display is available."""

from copy import deepcopy
from time import monotonic, sleep
import tkinter as tk
from tkinter import ttk
import unittest
from unittest.mock import patch

import review


RULE_A = '38948de5-67f5-4fad-81c3-85b3c23ce3ef'
RULE_B = '9952e9fc-db58-4e98-8c28-41425a859907'
STARTER = '00000000-0000-0000-0000-000000000101'
FLOW = '4a98d71d-82b9-4ad0-9c2c-d9a0a8489d82'


class ClientLoginPurposeTest(unittest.TestCase):
    def test_referrals_use_protected_endpoints_and_only_send_the_selected_id(self):
        client = review.Client(local=True)
        with patch.object(client, 'protected') as request:
            client.referrals()
            request.assert_called_once_with('/v1/moderation/data-exports')
            client.allow_retry(RULE_A)
            request.assert_called_with('/v1/moderation/data-exports/' + RULE_A, 'POST', {'decision': 'ALLOW_RETRY'})
            with self.assertRaises(ValueError):
                client.allow_retry('../bad')

    def test_urgent_report_precedes_ordinary_reports(self):
        data = [{'category': category, 'createdAt': '2026-03-12T10:00:00Z', 'reason': category}
                for category in ('OTHER', 'SAFETY_THREAT')]
        self.assertIn('SAFETY_THREAT', review.report_sections({}, data)[0][1])

    def test_moderator_login_requests_the_review_email_purpose(self):
        client = review.Client(local=True)
        with patch.object(client, 'request', side_effect=[{'id': FLOW}, {}]) as request:
            client.send_code('owner@example.test', gdpr_review=True)

        self.assertEqual(request.call_args_list[0].args[0],
                         'http://127.0.0.1:4433/self-service/login/api?purpose=gdpr-moderator-review')
        self.assertIn(f'/self-service/login?flow={FLOW}', request.call_args_list[1].args[0])

    def test_default_login_does_not_change_the_standard_email_purpose(self):
        client = review.Client(local=True)
        with patch.object(client, 'request', side_effect=[{'id': FLOW}, {}]) as request:
            client.send_code('owner@example.test')

        self.assertEqual(request.call_args_list[0].args[0], 'http://127.0.0.1:4433/self-service/login/api')

    def test_limit_counter_matches_the_generated_utf16_wire_validator(self):
        self.assertEqual(review.utf16_length('😀' * 30), 60)
        self.assertEqual(review.utf16_length('😀' * 31), 62)


class ModeratorLoginPurposeTest(unittest.TestCase):
    def setUp(self):
        self.root = tk.Tk()
        self.addCleanup(self.root.destroy)
        self.client = review.Client(local=True)
        patcher = patch.object(self.client, 'send_code')
        self.send_code = patcher.start()
        self.addCleanup(patcher.stop)
        self.desk = review.Desk(self.root, self.client)
        self.addCleanup(self.desk.worker.shutdown, wait=True, cancel_futures=True)

    def test_report_desk_sign_in_requests_the_standard_email(self):
        email = 'owner@example.test'
        entry = next(widget for widget in self.desk.body.winfo_children() if isinstance(widget, ttk.Entry))
        entry.insert(0, email)
        actions = next(widget for widget in self.desk.body.winfo_children() if isinstance(widget, ttk.Frame))
        submit = next(widget for widget in actions.winfo_children()
                      if isinstance(widget, ttk.Button) and widget.cget('text') == 'Email me a code')
        submit.invoke()
        deadline = monotonic() + 5
        while self.desk.busy and monotonic() < deadline:
            self.root.update()
            sleep(0.01)
        self.root.update()

        self.send_code.assert_called_once_with(email)


class RulesFixture:
    def __init__(self):
        self.active = {'revision': 1, 'rules': [
            {'id': RULE_A, 'name': 'First fixture', 'mode': 'FLAG', 'surfaces': ['ROUND'], 'phrases': ['first match']},
            {'id': RULE_B, 'name': 'Second fixture', 'mode': 'COUNT', 'surfaces': ['TEMPLATE'], 'phrases': ['second match']},
        ]}
        self.attempted_revisions = []
        self.evaluations = []
        self.lose_response = False

    def page(self):
        return {'items': [], 'textRulesEnabled': True}

    def moderation_rules(self):
        return {**deepcopy(self.active), 'starterRules': [
            {'id': STARTER, 'name': 'Starter fixture', 'mode': 'COUNT', 'surfaces': ['ROUND'],
             'phrases': ['synthetic starter']},
        ]}

    def publish(self, rules):
        self.active = {'revision': self.active['revision'] + 1, 'rules': deepcopy(rules)}

    def activate_rules(self, expected_revision, rules):
        self.attempted_revisions.append(expected_revision)
        if expected_revision != self.active['revision']:
            raise review.RequestFailure(409, 'MODERATION_RULES_CHANGED')
        self.publish(rules)
        if self.lose_response:
            raise OSError('fixture response lost after commit')
        return self.moderation_rules()

    def evaluate_rules(self, expected_revision, rules):
        self.evaluations.append((expected_revision, deepcopy(rules)))
        if expected_revision != self.active['revision']:
            raise review.RequestFailure(409, 'MODERATION_RULES_CHANGED')
        return {'revision': expected_revision,
                'draftSummary': {'matched': 1, 'wouldReview': 0, 'missedReviews': 1, 'benignReviews': 0},
                'samples': [
            {'surface': 'ROUND', 'text': 'Synthetic detection example', 'expectedMatch': True, 'expectedReview': True,
             'active': 'NONE', 'draft': 'COUNT'},
            {'surface': 'TEMPLATE', 'text': 'Synthetic clean example', 'expectedMatch': False, 'expectedReview': False,
             'active': 'FLAG', 'draft': 'NONE'},
        ]}


class RulesDeskRecoveryTest(unittest.TestCase):
    def setUp(self):
        self.root = tk.Tk()
        self.addCleanup(self.root.destroy)
        self.client = RulesFixture()
        self.desk = review.Desk(self.root, self.client)
        self.addCleanup(self.desk.worker.shutdown, wait=True, cancel_futures=True)
        self.desk.queue(self.client.page())
        self.root.update()
        self.click(self.button('Rules'))
        self.editor = self.desk.rules_editor
        self.assertIsNotNone(self.editor)

    def button(self, label):
        toolbar = next(widget for widget in self.desk.body.winfo_children() if isinstance(widget, ttk.Frame))
        return next(widget for widget in toolbar.winfo_children()
                    if isinstance(widget, ttk.Button) and widget.cget('text') == label)

    def click(self, button):
        label = button.cget('text')
        self.assertFalse(button.instate(['disabled']), label)
        button.invoke()
        deadline = monotonic() + 5
        while self.desk.busy and monotonic() < deadline:
            self.root.update()
            sleep(0.01)
        self.assertFalse(self.desk.busy, label)
        self.root.update()

    @patch('review.messagebox.askyesno', return_value=True)
    def test_conflicting_changes_require_explicit_rebase_and_keep_other_edits(self, confirm):
        self.editor.name.set('Local first rule')
        remote = self.client.moderation_rules()['rules']
        remote[0]['name'] = 'Remote first rule'
        remote[1]['name'] = 'Remote second rule'
        self.client.publish(remote)

        self.click(self.editor.activate_button)
        self.assertIn('Active rules changed', self.desk.status.get())
        self.assertEqual(self.editor.draft[RULE_A]['name'], 'Local first rule')
        self.assertTrue(self.editor.activate_button.instate(['disabled']))
        self.click(self.editor.refresh_button)
        self.assertEqual(self.editor.conflicts, [RULE_A])
        self.assertTrue(self.editor.activate_button.instate(['disabled']))

        confirm.return_value = False
        self.click(self.editor.rebase_button)
        self.assertEqual(self.editor.conflicts, [RULE_A])
        confirm.return_value = True
        self.click(self.editor.rebase_button)
        self.assertEqual(self.editor.draft[RULE_A]['name'], 'Local first rule')
        self.assertEqual(self.editor.draft[RULE_B]['name'], 'Remote second rule')
        self.click(self.editor.activate_button)
        self.assertEqual(self.client.attempted_revisions, [1, 2])
        self.assertEqual(self.client.active['revision'], 3)
        self.assertEqual([rule['name'] for rule in self.client.active['rules']],
                         ['Local first rule', 'Remote second rule'])

    @patch('review.messagebox.askyesno', return_value=True)
    def test_refresh_recovers_activation_if_the_committed_response_was_lost(self, _):
        self.editor.name.set('Committed once')
        self.client.lose_response = True
        self.click(self.editor.activate_button)
        self.assertIn('Activation unconfirmed', self.desk.status.get())
        self.assertTrue(self.editor.activate_button.instate(['disabled']))
        self.assertEqual(self.editor.draft[RULE_A]['name'], 'Committed once')

        self.click(self.editor.refresh_button)
        self.assertEqual(self.editor.active['revision'], 2)
        self.assertFalse(self.editor.changed())
        self.assertFalse(self.editor.stale)
        self.assertEqual(self.client.attempted_revisions, [1])

    def test_starters_and_evaluation_use_only_the_draft_until_activation(self):
        self.root.geometry('700x500')
        self.root.update()
        self.assertTrue(self.editor.evaluate_button.winfo_ismapped())
        self.click(self.editor.starters_button)
        self.assertEqual(self.editor.draft[STARTER]['mode'], 'COUNT')
        self.assertEqual(self.editor.table.item(STARTER, 'values')[1], 'Count matches')
        self.assertNotIn(STARTER, self.editor.active_rules)
        self.assertTrue(self.editor.starters_button.instate(['disabled']))
        self.click(self.editor.evaluate_button)

        dialog = next(widget for widget in self.desk.body.winfo_children() if isinstance(widget, tk.Toplevel))
        pane = dialog.winfo_children()[0]
        reader = next(child for frame in pane.winfo_children() for child in frame.winfo_children()
                      if isinstance(child, tk.Text))
        report = reader.get('1.0', 'end-1c')
        self.assertIn('Matched 1/2 · Would enter review 1', report)
        self.assertIn('Missed for review 1/1 · Benign sent to review 1/1', report)
        self.assertIn('Matched 1/2 · Would enter review 0', report)
        self.assertIn('Missed for review 1/1 · Benign sent to review 0/1', report)
        self.assertIn('Expected review · Active no match · Draft count matches', report)
        self.assertEqual(self.client.evaluations, [(1, list(self.editor.draft.values()))])
        self.assertEqual(self.client.attempted_revisions, [])
        self.assertEqual(self.client.active['revision'], 1)

        dialog.destroy()
        self.client.publish(self.client.active['rules'])
        self.click(self.editor.evaluate_button)
        self.assertIn('Active rules changed', self.desk.status.get())
        self.assertIn(STARTER, self.editor.draft)
        self.assertTrue(self.editor.evaluate_button.instate(['disabled']))

    def test_urgent_reports_display_priority_and_each_grouped_reason(self):
        created = '2026-01-01T10:00:00Z'
        report = {'id': RULE_A, 'targetType': 'ROUND', 'reason': 'First reason',
                  'category': 'SAFETY_THREAT', 'createdAt': created, 'urgent': True, 'reporterCount': 2}
        self.desk.queue({'items': [report]})
        self.root.update()
        pane = next(widget for widget in self.desk.body.winfo_children() if isinstance(widget, ttk.Panedwindow))
        table = next(widget for widget in pane.winfo_children()[0].winfo_children() if isinstance(widget, ttk.Treeview))
        self.assertIn('Urgent · Threat or immediate safety concern', table.item(RULE_A, 'values'))
        submissions = [
            {'category': 'SAFETY_THREAT', 'reason': 'First reason', 'createdAt': created},
            {'category': 'PHOTO_WITHOUT_PERMISSION', 'reason': 'Second reason', 'createdAt': created},
        ]
        sections = review.report_sections(report, submissions)
        self.assertEqual(sections[:2], [('Priority', 'Urgent'), ('Reporter count', '2')])
        self.assertIn('First reason', sections[2][1])
        self.assertIn('Second reason', sections[3][1])
        detail = {'source': 'REPORT', 'available': False, 'hasPhoto': False, 'hasThumbnail': False,
                  'submissions': submissions, 'moreSubmissions': True}
        with patch.object(self.desk, 'describe', wraps=self.desk.describe) as described:
            self.desk.review(report, detail, back=lambda: None, listed_evidence=None)
        self.assertIn(('More reports are waiting', 'Unread reports stay in the queue after you resolve this batch.'),
                      described.call_args.args[1])


if __name__ == '__main__':
    unittest.main()
