#!/usr/bin/env python3
"""Internal desktop client for reviewing reports and private-beta moderation observations."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from io import BytesIO
import json
import tkinter as tk
from tkinter import messagebox, simpledialog, ttk
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request
from uuid import UUID, uuid4

from PIL import Image


ITEM_NAMES = {'ROUND': 'Round', 'TEMPLATE': 'Template', 'ACCOUNT': 'Account', 'AVATAR': 'Profile photo'}
AUDIENCES = {'ROUND': 'Invited recipients', 'TEMPLATE': 'Public template'}
REPORT_CATEGORIES = {'SAFETY_THREAT': 'Threat or immediate safety concern',
                     'PHOTO_WITHOUT_PERMISSION': 'Photo shared without permission',
                     'BULLYING_OR_APPEARANCE': 'Bullying or appearance ranking', 'OTHER': 'Other'}
OUTCOMES = {'allow': 'Allowed', 'flag': 'Flagged', 'gore': 'Graphic injury',
            'sexual_activity': 'Sexual activity', 'pending': 'Pending', 'unavailable': 'Unavailable',
            'incomplete': 'Incomplete', 'disabled': 'Disabled', 'empty': 'No text found', 'read': 'Text found'}
RULE_MODES = {'OFF': 'Off', 'COUNT': 'Count matches', 'FLAG': 'Send to review'}
RULE_ACTIONS = {'NONE': 'No match', 'COUNT': 'Count matches', 'FLAG': 'Send to review'}
RULE_SURFACES = {'ROUND': 'Round wording', 'TEMPLATE': 'Public template wording'}


def display_time(value, pattern='%d %b %Y, %H:%M %Z'):
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone().strftime(pattern)
    except ValueError:
        return value


def outcome(value):
    return OUTCOMES.get(value, value.replace('_', ' ').capitalize()) if isinstance(value, str) else 'Unavailable'


def report_sections(report, submissions=()):
    sections = [('Priority', 'Urgent')] if report.get('urgent') else []
    if report.get('roundPhoto'):
        sections.append(('Reported item', 'Round photo'))
    if (count := report.get('reporterCount') or 0) > 1:
        sections.append(('Reporter count', str(count)))
    if submissions:
        urgent = {'SAFETY_THREAT', 'PHOTO_WITHOUT_PERMISSION'}
        for item in sorted(submissions, key=lambda row: row.get('category') not in urgent):
            category = REPORT_CATEGORIES.get(item.get('category'), 'Reported reason')
            sections.append((category, '\n'.join(filter(None, (display_time(item['createdAt']), item.get('reason'))))))
    else:
        category = REPORT_CATEGORIES.get(report.get('category'), 'Reported reason')
        sections.append((category, report.get('reason', '')))
    return sections


def evidence_sections(evidence):
    sections = []
    if text := evidence.get('text'):
        wording = ['Phrase rules · ' + outcome(text.get('outcome'))]
        if (revision := text.get('ruleRevision')) is not None:
            wording.append(f'Rules version {revision}')
        for rule in text.get('matchedRules') or []:
            wording.append(f'{rule["name"]} · {RULE_MODES.get(rule["mode"], rule["mode"])}')
        sections.append(('Submitted wording', '\n'.join(wording)))
    variants = evidence.get('photo', {}).get('variants', {})
    for key, name in (('main', 'Main photo'), ('thumbnail', 'Submitted thumbnail')):
        variant = variants.get(key)
        if not variant:
            continue
        if variant.get('derivedFrom') == 'main':
            sections.append(('Thumbnail', 'Generated from the main photo'))
            continue
        if variant.get('sameAs') == 'main':
            sections.append((name, 'Same file as the main photo'))
            continue
        if variant.get('outcome') == 'not_checked':
            sections.append((name, 'Not checked'))
            continue
        checks = []
        if open_moderate := variant.get('openModerate'):
            categories = ', '.join(map(outcome, open_moderate.get('categories', [])))
            checks.append('OpenModerate · ' + outcome(open_moderate.get('outcome'))
                          + (f' ({categories})' if categories else ''))
        if verdict := variant.get('singGuard'):
            score = variant.get('singGuardVerdictScore')
            score_label = f' · verdict score {score:.1%}' if type(score) in (float, int) and 0 <= score <= 1 else ''
            checks.append('SingGuard · ' + outcome(verdict) + score_label)
        if ocr := variant.get('ocr'):
            checks.append('Text extraction · ' + outcome(ocr))
        if checks:
            sections.append((name, '\n'.join(checks)))
    return sections


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class RequestFailure(Exception):
    def __init__(self, status, code=''):
        self.status = status
        self.code = code


class Client:
    def __init__(self, local=False):
        self.auth = 'http://127.0.0.1:4433' if local else 'https://howuliking-auth.zhaveli.com'
        self.api = 'http://127.0.0.1:8080'
        self.http = build_opener(NoRedirect())
        self.http.addheaders = [('User-Agent', 'howuliking-moderator/1.0')]
        self.session = ''
        self.flow = ''
        self.email = ''

    def request(self, url, method='GET', data=None, headers=None, *, jpeg=False, sending=False):
        accept = 'image/jpeg' if jpeg else 'application/json'
        headers = {**(headers or {}), 'Accept': accept + ', application/problem+json'}
        if data is not None:
            headers['Content-Type'] = 'application/json'
        req = Request(url, method=method, headers=headers,
                      data=json.dumps(data).encode() if data is not None else None)
        try:
            response = self.http.open(req, timeout=10)
        except HTTPError as err:
            with err:
                try:
                    problem = json.loads(err.read(65536))
                except (ValueError, UnicodeError):
                    problem = {}
                if sending and err.code == 400 and problem.get('state') == 'sent_email':
                    return {}
                raise RequestFailure(err.code, problem.get('code')) from None
        with response:
            raw = response.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise ValueError('Response exceeds limit')
            if jpeg:
                if response.headers.get_content_type() != 'image/jpeg':
                    raise ValueError('Unexpected photo format')
                return raw
            return json.loads(raw) if raw else {}

    def send_code(self, email, *, gdpr_review=False):
        self.email = email
        path = '/self-service/login/api'
        if gdpr_review:
            path += '?purpose=gdpr-moderator-review'
        self.flow = str(UUID(self.request(self.auth + path)['id']))
        self.login({'method': 'code', 'identifier': email}, sending=True)

    def login(self, fields, **options):
        return self.request(self.auth + '/self-service/login?' + urlencode({'flow': self.flow}), 'POST', fields,
                            self.session_headers(), **options)

    def session_headers(self):
        return {'X-Session-Token': self.session} if self.session else {}

    def email_code(self, code):
        result = self.login({'method': 'code', 'identifier': self.email, 'code': code})
        self.session = result['session_token']
        try:
            return self.page()
        except RequestFailure as failure:
            if failure.status == 403 and failure.code == 'MODERATOR_MFA_REQUIRED':
                return None
            raise

    def begin_enrollment(self):
        settings = self.request(self.auth + '/self-service/settings/api', headers=self.session_headers())
        for node in settings['ui']['nodes']:
            field = node['attributes']
            if node.get('group') == 'totp' and field.get('id') == 'totp_secret_key':
                return str(UUID(settings['id'])), field['text']['text']
        return None

    def finish_enrollment(self, flow, code):
        self.request(self.auth + '/self-service/settings?' + urlencode({'flow': flow}), 'POST',
                     {'method': 'totp', 'totp_code': code}, self.session_headers())

    def authenticate(self, code, *, referrals=False):
        flow = self.request(self.auth + '/self-service/login/api?aal=aal2', headers=self.session_headers())
        self.flow = str(UUID(flow['id']))
        result = self.login({'method': 'totp', 'totp_code': code})
        self.session = result.get('session_token') or self.session
        return self.referrals() if referrals else self.page()

    def referrals(self):
        return self.protected('/v1/moderation/data-exports')

    def allow_retry(self, reference):
        return self.protected('/v1/moderation/data-exports/' + str(UUID(reference)), 'POST',
                              {'decision': 'ALLOW_RETRY'})

    def protected(self, path, method='GET', data=None, **options):
        session = self.request(self.auth + '/sessions/whoami?tokenize_as=api', headers=self.session_headers())
        return self.request(self.api + path, method, data, {'Authorization': 'Bearer ' + session['tokenized']}, **options)

    def page(self, cursor=None):
        query = '?' + urlencode({'cursor': cursor}) if cursor else ''
        return self.protected('/v1/moderation/reports/page' + query)

    def flags(self, cursor=None):
        query = '?' + urlencode({'cursor': cursor}) if cursor else ''
        return self.protected('/v1/moderation/flags' + query)

    def open_flag(self, flag):
        return self.protected('/v1/moderation/flags/' + str(UUID(flag)) + '/review', 'POST')

    def moderation_rules(self, revision=None):
        query = '?' + urlencode({'revision': revision}) if revision is not None else ''
        return self.protected('/v1/moderation/rules' + query)

    def activate_rules(self, expected_revision, rules):
        payload = {'expectedRevision': expected_revision, 'rules': rules}
        return self.protected('/v1/moderation/rules', 'PUT', payload)

    def preview_rules(self, expected_revision, rules, surface, text):
        payload = {'expectedRevision': expected_revision, 'rules': rules, 'surface': surface, 'text': text}
        return self.protected('/v1/moderation/rules/preview', 'POST', payload)

    def evaluate_rules(self, expected_revision, rules):
        payload = {'expectedRevision': expected_revision, 'rules': rules}
        return self.protected('/v1/moderation/rules/evaluate', 'POST', payload)

    def report(self, report, suffix='', **kwargs):
        return self.protected('/v1/moderation/reports/' + str(UUID(report)) + suffix, **kwargs)

    def sign_out(self, *, clear_app_session=True):
        try:
            if self.session:
                try:
                    if clear_app_session:
                        self.protected('/v1/me/session', 'DELETE')
                finally:
                    self.request(self.auth + '/self-service/logout/api', 'DELETE', {'session_token': self.session})
        finally:
            self.session = self.flow = self.email = ''


class Desk:
    def __init__(self, root, client):
        self.root, self.client = root, client
        self.worker = ThreadPoolExecutor(max_workers=1)
        self.busy = False
        self.signed_in = False
        self.rules_editor = None
        root.title('how u liking? · Moderation')
        root.geometry('900x650')
        root.minsize(700, 500)
        root.protocol('WM_DELETE_WINDOW', lambda: self.sign_out(close=True))
        self.status = tk.StringVar()
        ttk.Label(root, textvariable=self.status, padding=(24, 10), wraplength=650).pack(side='bottom', fill='x')
        self.body = ttk.Frame(root, padding=24)
        self.body.pack(fill='both', expand=True)
        self.login_screen('email')

    def clear(self):
        self.rules_editor = None
        for widget in self.body.winfo_children():
            widget.destroy()
        self.image = None
        self.status.set('')

    def heading(self, text):
        ttk.Label(self.body, text=text, font=('TkDefaultFont', 18, 'bold')).pack(anchor='w', pady=(0, 14))

    def button(self, parent, label, fn):
        button = ttk.Button(parent, text=label, command=lambda: None if self.busy else fn())
        button.pack(side='left', padx=(0, 8))
        return button

    def reader(self, parent):
        pane = ttk.Frame(parent)
        pane.pack(fill='both', expand=True)
        text = tk.Text(pane, height=8, width=1, wrap='word', padx=12, pady=10,
                       font='TkDefaultFont', state='disabled')
        scrollbar = ttk.Scrollbar(pane, orient='vertical', command=text.yview)
        text.configure(yscrollcommand=scrollbar.set)
        text.tag_configure('section', font=('TkDefaultFont', 10, 'bold'), spacing1=6)
        text.tag_configure('body', spacing3=6)
        scrollbar.pack(side='right', fill='y')
        text.pack(side='left', fill='both', expand=True)
        return text

    def describe(self, text, sections):
        text.configure(state='normal')
        text.delete('1.0', 'end')
        for heading, content in sections:
            text.insert('end', heading + '\n', 'section')
            if content:
                text.insert('end', content + '\n', 'body')
        text.configure(state='disabled')

    def run(self, fn, done, *, failed=None):
        if self.busy:
            return
        self.busy = True
        self.status.set('Working…')
        future = self.worker.submit(fn)

        def poll():
            if not future.done():
                self.root.after(50, poll)
                return
            self.busy = False
            self.status.set('')
            try:
                done(future.result())
            except (OSError, ValueError, KeyError, RequestFailure) as error:
                code = getattr(error, 'status', None)
                if self.signed_in and code == 403 and getattr(error, 'code', '') == 'MODERATOR_MFA_REQUIRED':
                    self.referral_auth()
                elif self.signed_in and code in (401, 403):
                    self.signed_in = False
                    self.login_screen('email')
                    self.run(self.client.sign_out, lambda _: self.status.set('Session ended. Sign in again.'),
                             failed=lambda _: self.status.set('Access ended. Remote sign-out could not be confirmed.'))
                elif failed:
                    failed(code)
                else:
                    self.status.set({400: 'Check your code and try again.', 403: 'This account does not have moderator access.',
                                     410: 'This code expired. Start again.', 429: 'Too many requests. Wait before retrying.'}
                                    .get(code, 'Request could not be completed. Check connectivity and try again.'))
        self.root.after(50, poll)

    def login_screen(self, step):
        self.clear()
        self.heading('Moderator sign-in')
        label, action = {'email': ('Work email', 'Email me a code'), 'code': ('Email code', 'Continue'),
                         'totp': ('Authenticator code', 'Open reports')}[step]
        ttk.Label(self.body, text=label).pack(anchor='w')
        entry = ttk.Entry(self.body, width=42, show='' if step == 'email' else '•')
        entry.pack(anchor='w', pady=(4, 14))
        entry.focus_set()
        def submit():
            if self.busy or not (value := entry.get().strip()):
                return
            if step != 'email':
                entry.delete(0, 'end')
            if step == 'email':
                self.run(lambda: self.client.send_code(value), lambda _: self.login_screen('code'))
            elif step == 'code':
                self.run(lambda: self.client.email_code(value), lambda page: self.queue(page) if page is not None else self.login_screen('totp'))
            else:
                self.run(lambda: self.client.authenticate(value), self.queue)
        actions = ttk.Frame(self.body)
        actions.pack(anchor='w')
        self.button(actions, action, submit)
        if step == 'totp':
            self.button(actions, 'Set up an authenticator',
                        lambda: self.run(self.client.begin_enrollment, self.enrollment_screen))
        if step != 'email':
            self.button(actions, 'Start again', self.sign_out)
        entry.bind('<Return>', lambda _: submit())

    def enrollment_screen(self, setup):
        if setup is None:
            self.status.set('Setup is unavailable. Use your enrolled authenticator to sign in.')
            return
        flow, key = setup
        self.clear()
        self.heading('Set up an authenticator')
        ttk.Label(self.body, text='Add a time-based code in your authenticator using this setup key.').pack(anchor='w')
        ttk.Label(self.body, text=key, font='TkFixedFont', wraplength=500).pack(anchor='w', pady=(4, 14))
        ttk.Label(self.body, text='Enter the code from your authenticator').pack(anchor='w')
        entry = ttk.Entry(self.body, width=24, show='•')
        entry.pack(anchor='w', pady=(4, 14))
        entry.focus_set()

        def confirm():
            if self.busy or not (code := entry.get().strip()):
                return
            entry.delete(0, 'end')
            self.run(lambda: self.client.finish_enrollment(flow, code),
                     lambda _: self.sign_out(confirmation='Authenticator added. Sign in to open reports.'))

        actions = ttk.Frame(self.body)
        actions.pack(anchor='w')
        self.button(actions, 'Confirm setup', confirm)
        self.button(actions, 'Cancel setup', lambda: self.login_screen('totp'))
        entry.bind('<Return>', lambda _: confirm())

    def queue(self, page):
        self.signed_in = True
        self.inbox(page, model_flags=False)

    def flags(self, page):
        self.inbox(page, model_flags=True)

    def inbox(self, page, *, model_flags):
        self.clear()
        self.heading('Moderation queue')
        bar = ttk.Frame(self.body)
        bar.pack(fill='x', pady=(0, 12))
        fetch, show_page = (self.client.flags, self.flags) if model_flags else (self.client.page, self.queue)
        reports_button = self.button(bar, 'Reports', self.reload)
        if not model_flags:
            reports_button.state(['disabled'])
        if model_flags or page.get('modelFlagsEnabled'):
            flags_button = self.button(bar, 'Model flags', lambda: self.run(self.client.flags, self.flags))
            if model_flags:
                flags_button.state(['disabled'])
        if not model_flags and page.get('textRulesEnabled'):
            self.button(bar, 'Rules', self.open_rules)
        if not model_flags:
            self.button(bar, 'Export referrals', self.open_referrals)
        self.button(bar, 'Refresh', lambda: self.run(fetch, show_page))
        self.button(bar, 'Sign out', self.sign_out)
        items = {item['id']: item for item in page['items']}
        if not items:
            message = 'No flags awaiting review.' if model_flags else 'No reports awaiting review.'
            ttk.Label(self.body, text=message).pack(anchor='w')
            return

        panes = ttk.Panedwindow(self.body, orient='horizontal')
        listing = ttk.Frame(panes)
        panel = ttk.Frame(panes, padding=(12, 0, 0, 0))
        panes.add(listing, weight=3)
        panes.add(panel, weight=2)
        table = ttk.Treeview(listing, columns=('type', 'context', 'time'), show='headings', selectmode='browse')
        headings = [('type', 'Item', 102), ('context', 'Audience' if model_flags else 'Report', 180),
                    ('time', 'Observed' if model_flags else 'Received', 106)]
        for key, title, width in headings:
            table.heading(key, text=title)
            table.column(key, width=width, minwidth=70, stretch=key == 'context')
        scrollbar = ttk.Scrollbar(listing, orient='vertical', command=table.yview)
        table.configure(yscrollcommand=scrollbar.set)
        scrollbar.pack(side='right', fill='y')
        table.pack(side='left', fill='both', expand=True)
        time_key = 'observedAt' if model_flags else 'createdAt'
        for item in items.values():
            kind = item['targetType']
            if model_flags:
                context = AUDIENCES.get(kind, 'Profile')
            else:
                context = REPORT_CATEGORIES.get(item.get('category')) or ' '.join(item['reason'].split())
                if item.get('urgent'):
                    context = 'Urgent · ' + context
            table.insert('', 'end', iid=item['id'], values=(ITEM_NAMES.get(kind, kind), context,
                                                             display_time(item[time_key], '%d %b %H:%M')))
        ttk.Label(panel, text='Selected item', font=('TkDefaultFont', 12, 'bold')).pack(anchor='w', pady=(0, 6))
        preview = self.reader(panel)

        def show_selection(_=None):
            if not table.selection():
                self.describe(preview, [('Select an item to preview its details.', '')])
                return
            item = items[table.selection()[0]]
            audience = AUDIENCES.get(item['targetType'])
            sections = [('Audience', audience)] if audience else []
            sections.append(('Observed' if model_flags else 'Received', display_time(item[time_key])))
            if model_flags:
                sections += evidence_sections(item['result']) or [('Recorded findings', 'Open the case for details.')]
            else:
                sections += report_sections(item)
            self.describe(preview, sections)

        def open_selected():
            if self.busy or not table.selection():
                return
            item = items[table.selection()[0]]

            def open_review():
                report = self.client.open_flag(item['id']) if model_flags else item
                return report, self.client.report(report['id'], '/review')

            def return_to_queue():
                self.run(fetch, show_page)

            def failed(status):
                if status == 404:
                    return_to_queue()
                else:
                    self.status.set('Could not open this case. Try again.')

            self.run(open_review, lambda pair: self.review(*pair, back=return_to_queue,
                                                          listed_evidence=item.get('result')), failed=failed)

        table.bind('<<TreeviewSelect>>', show_selection)
        table.bind('<Double-1>', lambda _: open_selected())
        table.bind('<Return>', lambda _: open_selected())
        first = next(iter(items))
        table.selection_set(first)
        table.focus(first)
        table.focus_set()
        show_selection()
        footer = ttk.Frame(self.body)
        footer.pack(side='bottom', fill='x', pady=(12, 0))
        self.button(footer, 'Open review case', open_selected)
        if cursor := page.get('nextCursor'):
            self.button(footer, 'Next page', lambda: self.run(lambda: fetch(cursor), show_page))
        panes.pack(fill='both', expand=True)

    def reload(self):
        self.clear()
        self.run(self.client.page, self.queue, failed=lambda _: self.retry_queue())

    def open_referrals(self):
        self.run(self.client.referrals, self.referral_screen)

    def referral_auth(self):
        self.clear()
        self.heading('Export referrals')
        ttk.Label(self.body, text='Confirm access with your authenticator code.').pack(anchor='w')
        entry = ttk.Entry(self.body, width=20, show='•')
        entry.pack(anchor='w', pady=12)
        entry.focus_set()

        def verify():
            if self.busy or not (code := entry.get().strip()):
                return
            entry.delete(0, 'end')
            self.run(lambda: self.client.authenticate(code, referrals=True), self.referral_screen)

        bar = ttk.Frame(self.body)
        bar.pack(anchor='w')
        self.button(bar, 'Verify', verify)
        self.button(bar, 'Set up an authenticator',
                    lambda: self.run(self.client.begin_enrollment, self.enrollment_screen))
        self.button(bar, 'Back to reports', self.reload)
        entry.bind('<Return>', lambda _: verify())

    def referral_screen(self, rows):
        self.clear()
        self.heading('Export referrals')
        bar = ttk.Frame(self.body)
        bar.pack(fill='x', pady=(0, 12))
        self.button(bar, 'Back to reports', self.reload)
        self.button(bar, 'Refresh', self.open_referrals)
        self.button(bar, 'Sign out', self.sign_out)
        if not rows:
            ttk.Label(self.body, text='No pending export referrals.').pack(anchor='w')
            return
        ttk.Label(self.body, wraplength=600, text='Match the export reference to the verified support case. '
                  'Allowing a retry lets the requester start a fresh export in the app.').pack(anchor='w', pady=(0, 12))
        table = ttk.Treeview(self.body, columns=('reference', 'received'), show='headings', selectmode='browse')
        table.heading('reference', text='Export reference')
        table.column('reference', width=380)
        table.heading('received', text='Requested')
        for row in rows:
            table.insert('', 'end', iid=row['id'], values=(row['id'], display_time(row['requestedAt'])))

        def allow():
            if self.busy or not table.selection():
                self.status.set('Select a referral first.')
                return
            reference = table.selection()[0]
            if messagebox.askyesno('Allow a new export?',
                                   f'Have you verified the requester and matched this reference?\n\n{reference}\n\n'
                                   'This closes the referral. It does not send an archive.', parent=self.root):
                self.run(lambda: self.client.allow_retry(reference), lambda _: self.open_referrals(),
                         failed=lambda _: self.status.set('Retry unconfirmed. Refresh before deciding again.'))

        actions = ttk.Frame(self.body)
        actions.pack(side='bottom', fill='x', pady=(12, 0))
        self.button(actions, 'Allow self-service retry', allow)
        scroll = ttk.Scrollbar(self.body, command=table.yview)
        scroll.pack(side='right', fill='y')
        table.configure(yscrollcommand=scroll.set)
        table.pack(fill='both', expand=True)
        table.focus_set()

    def open_rules(self):
        def loaded(state):
            self.clear()
            self.rules_editor = RulesEditor(self, state)

        self.run(self.client.moderation_rules, loaded,
                 failed=lambda _: self.status.set('Rules could not be loaded. Try again.'))

    def retry_queue(self):
        self.clear()
        self.heading('Reports unavailable')
        self.button(self.body, 'Reload reports', self.reload)
        self.button(self.body, 'Sign out', self.sign_out)

    def review(self, r, detail, *, back, listed_evidence):
        self.clear()
        kind = r['targetType']
        self.heading(ITEM_NAMES.get(kind, kind) + ' review')
        actions = ttk.Frame(self.body)
        actions.pack(fill='x', pady=(0, 12))
        self.button(actions, 'Back to queue', back)
        self.button(actions, 'Sign out', self.sign_out)
        is_flag = detail.get('source') == 'MODEL_FLAG' or listed_evidence is not None
        source = 'Model flag' if is_flag else 'User report'
        date_label = 'Case opened' if is_flag else 'Received'
        sections = [(source, f'{date_label} {display_time(r["createdAt"])}')]
        if not is_flag:
            if detail.get('moreSubmissions'):
                sections.append(('More reports are waiting',
                                 'Unread reports stay in the queue after you resolve this batch.'))
            sections += report_sections(r, detail.get('submissions') or ())
        if detail['available']:
            if audience := AUDIENCES.get(kind):
                if (count := detail.get('recipientCount')) is not None:
                    recipients = 'recipient' if count == 1 else 'recipients'
                    audience += f' · {count} recorded {recipients}'
                sections.append(('Audience', audience))
            content = [detail['title'], detail['description']]
            content += [f'{index}. {prompt}' for index, prompt in enumerate(detail['questions'], 1)]
            sections.append(('Content', '\n'.join(filter(None, content))))
        else:
            sections.append(('Content unavailable', ''))
        evidence = detail.get('evidence') or listed_evidence or {}
        findings = evidence_sections(evidence)
        sections.append(('Automated checks', '' if findings else 'No findings available for this item.'))
        sections += findings
        content_panel = ttk.Frame(self.body)
        content_panel.rowconfigure(0, weight=1)
        content_panel.columnconfigure(0, weight=3, uniform='case')
        context_panel = ttk.Frame(content_panel)
        context_panel.grid(row=0, column=0, sticky='nsew')
        text = self.reader(context_panel)
        self.describe(text, sections)
        if evidence:
            def toggle_evidence():
                if evidence_button.cget('text') == 'Technical details':
                    evidence_button.configure(text='Case overview')
                    self.describe(text, [('Recorded evidence', json.dumps(evidence, indent=2, sort_keys=True))])
                else:
                    evidence_button.configure(text='Technical details')
                    self.describe(text, sections)
            evidence_button = self.button(actions, 'Technical details', toggle_evidence)
        if detail['hasPhoto'] or detail['hasThumbnail']:
            content_panel.columnconfigure(1, weight=2, uniform='case')
            photos = ttk.Frame(content_panel, padding=(12, 0, 0, 0))
            photos.grid(row=0, column=1, sticky='nsew')
            self.review_photos(photos, r['id'], detail, evidence)
        choices = ttk.Frame(self.body, padding=(0, 10))
        choices.pack(side='bottom', fill='x')
        ttk.Separator(self.body, orient='horizontal').pack(side='bottom', fill='x', pady=(8, 0))
        content_panel.pack(fill='both', expand=True)
        def decide(action, prompt, shared_photo=False):
            payload = {'action': action}
            if shared_photo:
                payload['removeSharedPhoto'] = True
            if detail.get('reviewBatchId'):
                payload['reviewBatchId'] = detail['reviewBatchId']
            if action == 'REMOVE' and kind != 'ACCOUNT':
                reason = simpledialog.askstring('Policy reason', 'Explain the restriction to the creator. Omit reporter details.', parent=self.root)
                if reason is None:
                    return
                if not reason.strip() or utf16_length(reason.strip()) > 500:
                    self.status.set('Use a reason between 1 and 500 characters.')
                    return
                payload['policyReason'] = reason.strip()
            if messagebox.askyesno('Resolve report', prompt, parent=self.root):
                self.clear()
                def uncertain(_):
                    self.retry_queue()
                    self.status.set('Decision unconfirmed. Reload the queue to check its current state.')
                self.run(lambda: self.client.report(r['id'], method='PATCH', data=payload),
                         lambda _: back(), failed=uncertain)
        self.button(choices, 'Keep content', lambda: decide('DISMISS', 'Close this case and keep the item as it is?'))
        if detail['available']:
            label = {'ROUND': 'Remove round', 'TEMPLATE': 'Unpublish template', 'ACCOUNT': 'Suspend account', 'AVATAR': 'Remove profile photo'}[r['targetType']]
            prompt = label + ' and close this report?'
            if r['targetType'] == 'ACCOUNT':
                prompt = 'Suspend this account, remove its rounds, unpublish its public templates and disable its push devices?'
            self.button(choices, label, lambda: decide('REMOVE', prompt))
            if detail.get('canRemoveSharedPhoto'):
                self.button(choices, 'Hide shared photo', lambda: decide(
                    'REMOVE', 'Hide every round using this photo and close this report?', True))

    def review_photos(self, parent, report_id, detail, evidence):
        ttk.Label(parent, text='Photo preview', font=('TkDefaultFont', 12, 'bold')).pack(anchor='w', pady=(0, 6))
        controls = ttk.Frame(parent)
        controls.pack(fill='x')
        label = ttk.Label(parent)
        label.pack(anchor='w', pady=(10, 4))
        preview_area = ttk.Frame(parent)
        preview_area.pack(fill='both', expand=True)
        preview = ttk.Label(preview_area, anchor='nw')
        preview.place(relwidth=1, relheight=1)
        original = None
        derived = evidence.get('photo', {}).get('variants', {}).get('thumbnail', {}).get('derivedFrom') == 'main'
        thumbnail_label = 'Generated thumbnail' if derived else 'Submitted thumbnail'

        def render(_=None):
            if original is None:
                return
            picture = original.copy()
            picture.thumbnail((max(1, preview_area.winfo_width()), max(1, min(320, preview_area.winfo_height()))))
            rendered = BytesIO()
            picture.save(rendered, format='PNG')
            self.image = tk.PhotoImage(data=rendered.getvalue())
            preview.configure(image=self.image)

        preview_area.bind('<Configure>', render)

        def photo(thumb):
            def show(raw):
                nonlocal original
                with Image.open(BytesIO(raw), formats=('JPEG',)) as picture:
                    original = picture.copy()
                label.configure(text=thumbnail_label if thumb else 'Main photo')
                render()
            suffix = '/photo?variant=THUMBNAIL' if thumb else '/photo'
            self.run(lambda: self.client.report(report_id, suffix, jpeg=True), show,
                     failed=lambda _: self.status.set('Photo preview unavailable. Try again or reopen the case.'))

        for caption, thumb, available in [('View main photo', False, detail['hasPhoto']),
                                          ('View ' + thumbnail_label.lower(), True, detail['hasThumbnail'])]:
            if available:
                control = ttk.Frame(controls)
                control.pack(fill='x', pady=(0, 4))
                self.button(control, caption, lambda thumb=thumb: photo(thumb))

    def sign_out(self, close=False, confirmation=''):
        if self.busy or (self.rules_editor and not self.rules_editor.confirm_leave()):
            return
        clear_app_session = self.signed_in
        self.signed_in = False
        self.clear()
        def finish(ok):
            if close:
                self.worker.shutdown(wait=False)
                self.root.destroy()
            else:
                self.login_screen('email')
                if ok:
                    self.status.set(confirmation)
                else:
                    self.status.set('Local session cleared. Remote sign-out could not be confirmed.')
        self.run(lambda: self.client.sign_out(clear_app_session=clear_app_session),
                 lambda _: finish(True), failed=lambda _: finish(False))


def index_rules(state):
    return {rule['id']: rule for rule in state['rules']}


def rebase_rules(base, draft, latest):
    merged = dict(latest)
    conflicts = []
    for rule_id in dict.fromkeys((*base, *draft)):
        original, edited, current = base.get(rule_id), draft.get(rule_id), latest.get(rule_id)
        if edited == original:
            continue
        if current != original and current != edited:
            conflicts.append(rule_id)
        if edited is None:
            merged.pop(rule_id, None)
        else:
            merged[rule_id] = edited
    return merged, conflicts


def utf16_length(value):
    """Match generated Java @Size validation's UTF-16 code-unit count."""
    return len(value.encode('utf-16-le')) // 2


class RulesEditor:
    def __init__(self, desk, state):
        self.desk = desk
        self.client = desk.client
        self.base = self.set_active(state)
        self.draft = dict(self.base)
        self.selected = None
        self.loading = self.waiting = self.stale = False
        self.conflicts = []
        self.version = tk.StringVar()
        self.name = tk.StringVar()
        self.mode = tk.StringVar()
        self.surfaces = {key: tk.BooleanVar() for key in RULE_SURFACES}
        self.sample = tk.StringVar()
        self.sample_surface = tk.StringVar(value=RULE_SURFACES['ROUND'])
        self.results = tk.StringVar()
        self.build()
        self.show_rules()

    def build(self):
        body = self.desk.body
        self.desk.heading('Rules')
        toolbar = ttk.Frame(body)
        toolbar.pack(fill='x', pady=(0, 7))
        self.desk.button(toolbar, 'Reports', self.back)
        self.refresh_button = self.desk.button(toolbar, 'Refresh active', self.refresh)
        self.starters_button = self.desk.button(toolbar, 'Add starter rules', self.add_starters)
        self.desk.button(toolbar, 'Sign out', self.desk.sign_out)
        ttk.Label(body, textvariable=self.version).pack(anchor='w', pady=(0, 7))
        footer = ttk.Frame(body)
        footer.pack(side='bottom', fill='x', pady=(9, 0))
        self.activate_button = self.desk.button(footer, 'Activate draft', self.activate)
        self.discard_button = self.desk.button(footer, 'Discard draft', self.discard)
        self.previous_button = self.desk.button(footer, 'Load previous as draft', self.load_previous)
        self.rebase_button = self.desk.button(footer, 'Keep my edits', self.keep_edits)
        self.rebase_button.pack_forget()

        panes = ttk.Panedwindow(body, orient='horizontal')
        panes.pack(fill='both', expand=True)
        listing = ttk.Frame(panes)
        editor = ttk.Frame(panes, padding=(12, 0, 0, 0))
        panes.add(listing, weight=2)
        panes.add(editor, weight=3)
        controls = ttk.Frame(listing)
        controls.pack(fill='x', pady=(0, 5))
        self.add_button = self.desk.button(controls, 'Add rule', self.add_rule)
        self.remove_button = self.desk.button(controls, 'Remove from draft', self.remove_rule)
        self.table = ttk.Treeview(listing, columns=('name', 'action', 'count'), show='headings',
                                  selectmode='browse', height=5)
        for key, label, width in [('name', 'Rule', 116), ('action', 'Draft mode', 99), ('count', '7 days', 50)]:
            self.table.heading(key, text=label)
            self.table.column(key, width=width, minwidth=width, stretch=key == 'name',
                              anchor='e' if key == 'count' else 'w')
        scrollbar = ttk.Scrollbar(listing, orient='vertical', command=self.table.yview)
        self.table.configure(yscrollcommand=scrollbar.set)
        scrollbar.pack(side='right', fill='y')
        self.table.pack(side='left', fill='both', expand=True)
        self.table.bind('<<TreeviewSelect>>', self.select_rule)
        self.build_rule_fields(editor)
        self.build_preview(editor)

    def build_rule_fields(self, editor):
        # On compact windows the phrase field shrinks before hiding the test controls.
        editor.columnconfigure(0, weight=3)
        editor.columnconfigure(1, weight=2)
        editor.rowconfigure(4, weight=1)
        ttk.Label(editor, text='Rule name').grid(row=0, column=0, sticky='w')
        ttk.Label(editor, text='Draft mode').grid(row=0, column=1, sticky='w', padx=(8, 0))
        self.name_entry = ttk.Entry(editor, textvariable=self.name, width=12)
        self.name_entry.grid(row=1, column=0, sticky='ew')
        mode = ttk.Combobox(editor, textvariable=self.mode, values=tuple(RULE_MODES.values()),
                            width=14, state='readonly')
        mode.grid(row=1, column=1, sticky='ew', padx=(8, 0))
        self.editor_controls = [self.name_entry, mode]
        scope = ttk.Frame(editor)
        scope.grid(row=2, column=0, columnspan=2, sticky='ew', pady=(5, 0))
        for key, label in RULE_SURFACES.items():
            checkbox = ttk.Checkbutton(scope, text=label, variable=self.surfaces[key])
            checkbox.pack(side='left', padx=(0, 6))
            self.editor_controls.append(checkbox)
        ttk.Label(editor, text='Phrases, one per line').grid(row=3, column=0, columnspan=2, sticky='w')
        phrase_box = ttk.Frame(editor)
        phrase_box.grid(row=4, column=0, columnspan=2, sticky='nsew')
        self.phrases = tk.Text(phrase_box, height=3, width=1, wrap='word', font='TkDefaultFont')
        bar = ttk.Scrollbar(phrase_box, orient='vertical', command=self.phrases.yview)
        self.phrases.configure(yscrollcommand=bar.set)
        bar.pack(side='right', fill='y')
        self.phrases.pack(side='left', fill='both', expand=True)
        self.phrases.bind('<<Modified>>', self.phrases_changed)
        for field in (self.name, self.mode, *self.surfaces.values()):
            field.trace_add('write', self.edit_rule)

    def build_preview(self, editor):
        ttk.Label(editor, text='Sample wording').grid(row=5, column=0, sticky='w', pady=(8, 0))
        ttk.Label(editor, text='Test surface').grid(row=5, column=1, sticky='w', padx=(8, 0), pady=(8, 0))
        sample_entry = ttk.Entry(editor, textvariable=self.sample, width=12)
        sample_entry.grid(row=6, column=0, sticky='ew')
        surfaces = ttk.Combobox(editor, textvariable=self.sample_surface, values=tuple(RULE_SURFACES.values()),
                                width=14, state='readonly')
        surfaces.grid(row=6, column=1, sticky='ew', padx=(8, 0))
        self.sample_controls = [sample_entry, surfaces]
        results = ttk.Frame(editor)
        results.grid(row=7, column=0, columnspan=2, sticky='ew', pady=(5, 0))
        self.preview_button = self.desk.button(results, 'Test wording', self.preview)
        result_label = ttk.Label(results, textvariable=self.results, wraplength=230, justify='left')
        result_label.pack(side='left', fill='x')
        results.bind('<Configure>', lambda event: result_label.configure(
            wraplength=max(80, event.width - self.preview_button.winfo_reqwidth() - 12)))
        evaluation = ttk.Frame(editor)
        evaluation.grid(row=8, column=0, columnspan=2, sticky='ew', pady=(5, 0))
        self.evaluate_button = self.desk.button(evaluation, 'Evaluate filters', self.evaluate)
        for field in (self.sample, self.sample_surface):
            field.trace_add('write', self.reset_preview)

    def set_active(self, state):
        self.active = state
        self.active_rules = index_rules(state)
        self.counts = {entry['id']: entry['count'] for entry in state.get('counts7d') or []}
        return self.active_rules

    def changed(self):
        return self.draft != self.base

    def confirm_leave(self):
        return not self.changed() or messagebox.askyesno('Leave Rules', 'Discard this draft and leave Rules?',
                                                        parent=self.desk.root)

    def back(self):
        if self.confirm_leave():
            self.desk.reload()

    def describe_row(self, rule):
        rule_id = rule['id']
        count = self.counts.get(rule_id, 0) if rule_id in self.active_rules else '—'
        return rule['name'] or 'Untitled rule', RULE_MODES[rule['mode']], count

    def show_rules(self):
        self.table.delete(*self.table.get_children())
        for rule_id, rule in self.draft.items():
            self.table.insert('', 'end', iid=rule_id, values=self.describe_row(rule))
        if self.selected not in self.draft:
            self.selected = next(iter(self.draft), None)
        if self.selected:
            self.table.selection_set(self.selected)
            self.table.focus(self.selected)
            self.table.see(self.selected)
        self.show_selection()

    def select_rule(self, _):
        selected = next(iter(self.table.selection()), None)
        if selected is None or selected == self.selected:
            return
        if self.waiting:
            if self.selected in self.draft:
                self.table.selection_set(self.selected)
            return
        self.edit_rule()
        self.selected = selected
        self.show_selection()

    def show_selection(self):
        rule = self.draft.get(self.selected, {})
        self.loading = True
        self.name.set(rule.get('name', ''))
        self.mode.set(RULE_MODES[rule.get('mode', 'OFF')])
        for key, field in self.surfaces.items():
            field.set(key in rule.get('surfaces', []))
        self.phrases.configure(state='normal')
        self.phrases.delete('1.0', 'end')
        self.phrases.insert('1.0', '\n'.join(rule.get('phrases', [])))
        self.phrases.edit_modified(False)
        self.loading = False
        self.reset_preview()

    def phrases_changed(self, _):
        if self.phrases.edit_modified():
            self.phrases.edit_modified(False)
            self.edit_rule()

    def edit_rule(self, *_):
        if self.loading or self.waiting or self.conflicts or self.selected is None:
            return
        mode = next(key for key, label in RULE_MODES.items() if label == self.mode.get())
        phrases = [line.strip() for line in self.phrases.get('1.0', 'end-1c').splitlines() if line.strip()]
        previous = self.draft[self.selected]
        surfaces = [key for key, field in self.surfaces.items() if field.get()]
        if set(surfaces) == set(previous['surfaces']):
            surfaces = previous['surfaces']
        edited = {**previous, 'name': self.name.get().strip(), 'mode': mode, 'surfaces': surfaces, 'phrases': phrases}
        self.draft[self.selected] = edited
        self.table.item(self.selected, values=self.describe_row(edited))
        self.reset_preview()

    def reset_preview(self, *_):
        self.results.set('')
        self.update_controls()

    def update_controls(self):
        changed = self.changed()
        revision = f'Active version {self.active["revision"]}' + (' · Draft edits' if changed else '')
        self.version.set(revision + ' · Matched items, last 7 days')
        edit = not (self.waiting or self.conflicts)
        for widget in self.editor_controls:
            widget.state(['!disabled' if edit and self.selected else 'disabled'])
        self.phrases.configure(state='normal' if edit and self.selected else 'disabled')
        for widget in self.sample_controls:
            widget.state(['!disabled' if not self.waiting else 'disabled'])
        buttons = [(self.add_button, edit and len(self.draft) < 32),
                   (self.starters_button, edit and bool(self.missing_starters())),
                   (self.remove_button, edit and self.selected is not None and len(self.draft) > 1),
                   (self.refresh_button, not self.waiting),
                   (self.previous_button, edit and not changed and not self.stale
                    and self.active.get('previousRevision') is not None),
                   (self.preview_button, edit and not self.stale and bool(self.sample.get().strip())),
                   (self.evaluate_button, edit and not self.stale),
                   (self.activate_button, edit and changed and not self.stale),
                   (self.discard_button, not self.waiting and changed)]
        for button, enabled in buttons:
            button.state(['!disabled' if enabled else 'disabled'])
        if self.conflicts:
            self.rebase_button.pack(side='left', padx=(0, 8))
            self.rebase_button.state(['disabled' if self.waiting else '!disabled'])
        else:
            self.rebase_button.pack_forget()

    def add_rule(self):
        self.selected = str(uuid4())
        self.draft[self.selected] = {'id': self.selected, 'name': '', 'mode': 'COUNT',
                                     'surfaces': list(RULE_SURFACES), 'phrases': []}
        self.show_rules()
        self.name_entry.focus_set()

    def missing_starters(self):
        return [rule for rule in self.active.get('starterRules', []) if rule['id'] not in self.draft]

    def add_starters(self):
        self.edit_rule()
        starters = self.missing_starters()
        if len(self.draft) + len(starters) > 32:
            self.desk.status.set('Make room in the draft before adding the starter rules. The limit is 32 rules.')
            return
        if sum(len(rule['phrases']) for rule in [*self.draft.values(), *starters]) > 256:
            self.desk.status.set('Make room in the draft before adding starter phrases. The limit is 256 phrases.')
            return
        self.draft.update((rule['id'], rule) for rule in starters)
        self.selected = starters[0]['id']
        self.show_rules()
        self.desk.status.set('Starter rules added in Count matches mode.')

    def remove_rule(self):
        del self.draft[self.selected]
        self.show_rules()

    def validate(self):
        self.edit_rule()
        if not 1 <= len(self.draft) <= 32:
            self.desk.status.set('Keep between 1 and 32 rules in the draft.')
            return False
        for rule in self.draft.values():
            if not rule['name'] or utf16_length(rule['name']) > 60:
                message = 'Give each rule a name of up to 60 characters.'
            elif len(rule['phrases']) > 128 or any(utf16_length(phrase) > 120 for phrase in rule['phrases']):
                message = 'Use up to 128 phrases, with at most 120 characters per phrase.'
            elif rule['mode'] != 'OFF' and (not rule['surfaces'] or not rule['phrases']):
                message = 'Choose a surface and enter a phrase for each enabled rule.'
            else:
                continue
            self.selected = rule['id']
            self.show_rules()
            self.desk.status.set(message)
            return False
        if sum(len(rule['phrases']) for rule in self.draft.values()) > 256:
            self.desk.status.set('Keep 256 phrases or fewer across all rules.')
            return False
        return True

    def request(self, fn, done, failed):
        if self.desk.busy:
            return
        self.waiting = True
        self.update_controls()

        def finish(callback, result):
            self.waiting = False
            callback(result)
            self.update_controls()

        self.desk.run(fn, lambda result: finish(done, result), failed=lambda status: finish(failed, status))

    def refresh(self):
        def loaded(state):
            latest = self.set_active(state)
            merged, self.conflicts = rebase_rules(self.base, self.draft, latest)
            self.stale = False
            if self.conflicts:
                names = ', '.join((self.draft.get(key) or self.base[key])['name'] for key in self.conflicts)
                self.desk.status.set(f'Active edits overlap your draft ({names}). Keep your edits or discard the draft.')
            else:
                self.base, self.draft = latest, merged
                self.desk.status.set('Active rules refreshed.' + (' Your draft is still open.' if self.changed() else ''))
            self.show_rules()

        self.request(self.client.moderation_rules, loaded,
                     lambda _: self.desk.status.set('Could not refresh active rules. Your draft is still open.'))

    def keep_edits(self):
        names = ', '.join((self.draft.get(key) or self.base[key])['name'] for key in self.conflicts)
        if not messagebox.askyesno('Keep draft edits', f'Use your edits to {names} in the draft over the newer values?',
                                   parent=self.desk.root):
            return
        latest = self.active_rules
        self.draft, _ = rebase_rules(self.base, self.draft, latest)
        self.base, self.conflicts = latest, []
        self.show_rules()
        self.desk.status.set('Draft updated against the active version. Review it before activating.')

    def discard(self):
        if not messagebox.askyesno('Discard draft', 'Discard your draft edits?', parent=self.desk.root):
            return
        self.base = self.active_rules
        self.draft, self.conflicts = dict(self.base), []
        self.show_rules()
        self.desk.status.set('Draft discarded.' + (' Refresh to confirm the active version.' if self.stale else ''))

    def load_previous(self):
        revision = self.active['previousRevision']

        def loaded(state):
            self.draft = index_rules(state)
            self.show_rules()
            self.desk.status.set(f'Version {revision} loaded as a draft.')

        self.request(lambda: self.client.moderation_rules(revision), loaded,
                     lambda _: self.desk.status.set('Could not load the previous version. Refresh and try again.'))

    def stale_rules(self):
        self.stale = True
        self.results.set('')
        self.desk.status.set('Active rules changed. Refresh active rules to keep working on your draft.')

    def activate(self):
        if not self.validate() or not messagebox.askyesno('Activate draft', 'Apply these rules to new submissions?',
                                                         parent=self.desk.root):
            return
        revision, rules = self.active['revision'], list(self.draft.values())

        def saved(state):
            self.base = self.set_active(state)
            self.draft = dict(self.base)
            self.show_rules()
            self.desk.status.set(f'Rules version {state["revision"]} activated.')

        def failed(status):
            if status == 409:
                self.stale_rules()
            elif status == 400 or status == 422:
                self.desk.status.set('Check the rule names, surfaces and phrases, then try again.')
            else:
                self.stale = True
                self.desk.status.set('Activation unconfirmed. Refresh active rules before trying again.')

        self.request(lambda: self.client.activate_rules(revision, rules), saved, failed)

    def preview(self):
        if not self.validate():
            return
        sample = self.sample.get().strip()
        if utf16_length(sample) > 2000:
            self.desk.status.set('Test wording can contain up to 2,000 characters.')
            return
        revision, rules = self.active['revision'], list(self.draft.values())
        surface = next(key for key, label in RULE_SURFACES.items() if label == self.sample_surface.get())

        def shown(result):
            labels = []
            for key, label in [('active', 'Active'), ('draft', 'Draft')]:
                check = result[key]
                action = RULE_ACTIONS.get(check['action'], 'No match')
                matches = check['matches']
                if matches:
                    representative = next((match for match in matches if match['mode'] == check['action']), matches[0])
                    match_name = representative['name']
                    if len(matches) > 1:
                        match_name += f' +{len(matches) - 1}'
                    action += f' ({match_name})'
                labels.append(f'{label} · {action}')
            self.results.set('\n'.join(labels))

        def failed(status):
            if status == 409:
                self.stale_rules()
            else:
                self.desk.status.set('Could not test this wording. Check the draft and try again.')

        self.results.set('')
        self.request(lambda: self.client.preview_rules(revision, rules, surface, sample), shown, failed)

    def evaluate(self):
        if not self.validate():
            return
        revision, rules = self.active['revision'], list(self.draft.values())

        def failed(status):
            if status == 409:
                self.stale_rules()
            else:
                self.desk.status.set('Could not evaluate the filters. Check the draft and try again.')

        self.request(lambda: self.client.evaluate_rules(revision, rules), self.show_evaluation, failed)

    def show_evaluation(self, result):
        samples = result['samples']
        expected_review = [sample.get('expectedReview', sample['expectedMatch']) for sample in samples]
        review_count = sum(expected_review)
        benign = sum(not sample['expectedMatch'] for sample in samples)
        summary = []
        for key, label in [('active', f'Active v{result["revision"]}'), ('draft', 'Draft')]:
            counts = result.get(f'{key}Summary')
            if counts is None:
                # Older servers return the examples without summary counts.
                counts = {
                    'matched': sum(sample[key] != 'NONE' for sample in samples),
                    'wouldReview': sum(sample[key] == 'FLAG' for sample in samples),
                    'missedReviews': sum(expected and sample[key] != 'FLAG' for sample, expected in zip(samples, expected_review)),
                    'benignReviews': sum(not sample['expectedMatch'] and sample[key] == 'FLAG' for sample in samples),
                }
            matched, queued = counts['matched'], counts['wouldReview']
            missed, benign_queued = counts['missedReviews'], counts['benignReviews']
            summary.append((label, f'Matched {matched}/{len(samples)} · Would enter review {queued}\n'
                                   f'Missed for review {missed}/{review_count} · '
                                   f'Benign sent to review {benign_queued}/{benign}'))
        examples = []
        for sample, needs_review in zip(samples, expected_review):
            expected = 'review' if needs_review else 'match' if sample['expectedMatch'] else 'no match'
            active = RULE_ACTIONS.get(sample['active'], 'No match')
            draft = RULE_ACTIONS.get(sample['draft'], 'No match')
            examples.append((f'{RULE_SURFACES[sample["surface"]]} · {sample["text"]}',
                             f'Expected {expected} · Active {active.lower()} · Draft {draft.lower()}'))

        dialog = tk.Toplevel(self.desk.body)
        dialog.title('Filter evaluation')
        dialog.transient(self.desk.root)
        dialog.geometry('620x470')
        dialog.minsize(420, 320)
        pane = ttk.Frame(dialog, padding=16)
        pane.pack(fill='both', expand=True)
        ttk.Label(pane, text=f'{len(samples)} synthetic examples', font=('TkDefaultFont', 14, 'bold')).pack(anchor='w')
        ttk.Label(pane, text='Count matches records rule hits. Send to review adds matching submissions to the queue.',
                  wraplength=360).pack(anchor='w', pady=(3, 10))
        footer = ttk.Frame(pane)
        footer.pack(side='bottom', fill='x', pady=(8, 0))
        close = self.desk.button(footer, 'Close', dialog.destroy)
        self.desk.describe(self.desk.reader(pane), [*summary, *examples])
        dialog.bind('<Escape>', lambda _: dialog.destroy())
        dialog.wait_visibility()
        dialog.grab_set()
        close.focus_set()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--local', action='store_true', help='use Compose Kratos with the loopback API')
    args = parser.parse_args()
    root = tk.Tk()
    Desk(root, Client(args.local))
    root.mainloop()
