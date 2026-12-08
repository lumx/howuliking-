#!/usr/bin/env python3
"""Internal desktop client for reviewing reports and private-beta moderation observations."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from io import BytesIO
import json
import tkinter as tk
from tkinter import messagebox, ttk
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request
from uuid import UUID

from PIL import Image


ITEM_NAMES = {'ROUND': 'Round', 'TEMPLATE': 'Template', 'ACCOUNT': 'Account', 'AVATAR': 'Profile photo'}
AUDIENCES = {'ROUND': 'Invited recipients', 'TEMPLATE': 'Public template'}
OUTCOMES = {'allow': 'Allowed', 'flag': 'Flagged', 'gore': 'Graphic injury',
            'sexual_activity': 'Sexual activity', 'pending': 'Pending', 'unavailable': 'Unavailable',
            'incomplete': 'Incomplete', 'disabled': 'Disabled', 'empty': 'No text found', 'read': 'Text found'}


def display_time(value, pattern='%d %b %Y, %H:%M %Z'):
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone().strftime(pattern)
    except ValueError:
        return value


def outcome(value):
    return OUTCOMES.get(value, value.replace('_', ' ').capitalize()) if isinstance(value, str) else 'Unavailable'


def evidence_sections(evidence):
    sections = []
    if text := evidence.get('text'):
        sections.append(('Submitted wording', 'Phrase rules · ' + outcome(text.get('outcome'))))
    variants = evidence.get('photo', {}).get('variants', {})
    for key, name in (('main', 'Main photo'), ('thumbnail', 'Submitted thumbnail')):
        variant = variants.get(key)
        if not variant:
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
        self.api = 'http://127.0.0.1:8080' if local else 'https://howuliking-api.zhaveli.com'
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

    def send_code(self, email):
        self.email = email
        self.flow = str(UUID(self.request(self.auth + '/self-service/login/api')['id']))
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

    def authenticate(self, code):
        flow = self.request(self.auth + '/self-service/login/api?aal=aal2', headers=self.session_headers())
        self.flow = str(UUID(flow['id']))
        result = self.login({'method': 'totp', 'totp_code': code})
        self.session = result.get('session_token') or self.session
        return self.page()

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
                if self.signed_in and code in (401, 403):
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
            context = AUDIENCES.get(kind, 'Profile') if model_flags else ' '.join(item['reason'].split())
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
                sections.append(('Reported reason', item['reason']))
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
            sections.append(('Reported reason', r['reason']))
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
            self.review_photos(photos, r['id'], detail)
        choices = ttk.Frame(self.body, padding=(0, 10))
        choices.pack(side='bottom', fill='x')
        ttk.Separator(self.body, orient='horizontal').pack(side='bottom', fill='x', pady=(8, 0))
        content_panel.pack(fill='both', expand=True)
        def decide(action, prompt):
            if messagebox.askyesno('Resolve report', prompt, parent=self.root):
                self.clear()
                def uncertain(_):
                    self.retry_queue()
                    self.status.set('Decision unconfirmed. Reload the queue to check its current state.')
                self.run(lambda: self.client.report(r['id'], method='PATCH', data={'action': action}),
                         lambda _: back(), failed=uncertain)
        self.button(choices, 'Keep content', lambda: decide('DISMISS', 'Close this case and keep the item as it is?'))
        if detail['available']:
            label = {'ROUND': 'Remove round', 'TEMPLATE': 'Unpublish template', 'ACCOUNT': 'Suspend account', 'AVATAR': 'Remove profile photo'}[r['targetType']]
            prompt = label + ' and close this report?'
            if r['targetType'] == 'ACCOUNT':
                prompt = 'Suspend this account, remove its rounds, unpublish its public templates and disable its push devices?'
            self.button(choices, label, lambda: decide('REMOVE', prompt))

    def review_photos(self, parent, report_id, detail):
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
                label.configure(text='Submitted thumbnail' if thumb else 'Main photo')
                render()
            suffix = '/photo?variant=THUMBNAIL' if thumb else '/photo'
            self.run(lambda: self.client.report(report_id, suffix, jpeg=True), show,
                     failed=lambda _: self.status.set('Photo preview unavailable. Try again or reopen the case.'))

        for caption, thumb, available in [('View main photo', False, detail['hasPhoto']),
                                          ('View submitted thumbnail', True, detail['hasThumbnail'])]:
            if available:
                control = ttk.Frame(controls)
                control.pack(fill='x', pady=(0, 4))
                self.button(control, caption, lambda thumb=thumb: photo(thumb))

    def sign_out(self, close=False, confirmation=''):
        if self.busy:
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


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--local', action='store_true', help='use the local Compose API and Kratos')
    args = parser.parse_args()
    root = tk.Tk()
    Desk(root, Client(args.local))
    root.mainloop()
