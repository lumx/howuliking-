#!/usr/bin/env python3
"""Internal desktop client for reviewing reports and private-beta moderation observations."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
import tkinter as tk
from tkinter import messagebox, ttk
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request
from uuid import UUID

from PIL import Image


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
        root.geometry('760x640')
        root.minsize(560, 440)
        root.protocol('WM_DELETE_WINDOW', lambda: self.sign_out(close=True))
        self.body = ttk.Frame(root, padding=24)
        self.body.pack(fill='both', expand=True)
        self.status = tk.StringVar()
        ttk.Label(root, textvariable=self.status, padding=(24, 10), wraplength=680).pack(fill='x')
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
        self.clear()
        self.heading('Reported items')
        bar = ttk.Frame(self.body)
        bar.pack(fill='x', pady=(0, 12))
        self.button(bar, 'Refresh', self.reload)
        if page.get('modelFlagsEnabled'):
            self.button(bar, 'Model flags', lambda: self.run(self.client.flags, self.flags))
        if page.get('nextCursor'):
            self.button(bar, 'Next page', lambda: self.run(lambda: self.client.page(page['nextCursor']), self.queue))
        self.button(bar, 'Sign out', self.sign_out)
        items = {r['id']: r for r in page['items']}
        if not items:
            ttk.Label(self.body, text='No reports awaiting review.').pack(anchor='w')
            return
        table = ttk.Treeview(self.body, columns=('type', 'date', 'reason'), show='headings', selectmode='browse')
        for key, title, width in [('type', 'Reported item', 90), ('date', 'Reported at', 175), ('reason', 'Reason', 320)]:
            table.heading(key, text=title)
            table.column(key, width=width, stretch=(key == 'reason'))
        for r in items.values():
            table.insert('', 'end', iid=r['id'], values=(r['targetType'].title(), r['createdAt'], r['reason']))
        table.pack(fill='both', expand=True)
        def open_selected():
            if not self.busy and table.selection():
                r = items[table.selection()[0]]
                self.run(lambda: self.client.report(r['id'], '/review'), lambda detail: self.review(r, detail),
                         failed=lambda _: self.reload())
        table.bind('<Double-1>', lambda _: open_selected())
        table.bind('<Return>', lambda _: open_selected())
        footer = ttk.Frame(self.body, padding=(0, 10))
        footer.pack(fill='x')
        self.button(footer, 'Review selected report', open_selected)

    def flags(self, page):
        self.clear()
        self.heading('Flagged content')
        bar = ttk.Frame(self.body)
        bar.pack(fill='x', pady=(0, 12))
        self.button(bar, 'Reported items', self.reload)
        self.button(bar, 'Refresh', lambda: self.run(self.client.flags, self.flags))
        if page.get('nextCursor'):
            self.button(bar, 'Next page', lambda: self.run(lambda: self.client.flags(page['nextCursor']), self.flags))
        self.button(bar, 'Sign out', self.sign_out)
        if not page['items']:
            ttk.Label(self.body, text='No flags awaiting review.').pack(anchor='w')
            return
        items = {f['id']: f for f in page['items']}
        table = ttk.Treeview(self.body, columns=('type','observed'), show='headings', selectmode='browse', height=5)
        table.heading('type',text='Item')
        table.heading('observed',text='Observed at')
        for flag in items.values():
            table.insert('', 'end', iid=flag['id'], values=(flag['targetType'].title(), flag['observedAt']))
        table.pack(fill='x')
        evidence = tk.Text(self.body, height=10, wrap='word', padx=10, pady=8, state='disabled')
        evidence.pack(fill='both', expand=True, pady=8)
        def show(_):
            if table.selection():
                evidence.configure(state='normal')
                evidence.delete('1.0','end')
                evidence.insert('end', json.dumps(items[table.selection()[0]]['result'], indent=2, sort_keys=True))
                evidence.configure(state='disabled')
        table.bind('<<TreeviewSelect>>', show)
        table.selection_set(next(iter(items)))
        def open_case():
            if table.selection():
                selected = table.selection()[0]
                def fetch():
                    report = self.client.open_flag(selected)
                    return report, self.client.report(report['id'], '/review')
                self.run(fetch, lambda pair: self.review(*pair))
        footer = ttk.Frame(self.body)
        footer.pack(fill='x')
        self.button(footer, 'Open review case', open_case)

    def reload(self):
        self.clear()
        self.run(self.client.page, self.queue, failed=lambda _: self.retry_queue())

    def retry_queue(self):
        self.clear()
        self.heading('Reports unavailable')
        self.button(self.body, 'Reload reports', self.reload)
        self.button(self.body, 'Sign out', self.sign_out)

    def review(self, r, detail):
        self.clear()
        self.heading(r['targetType'].title() + ' report')
        actions = ttk.Frame(self.body)
        actions.pack(fill='x', pady=(0, 12))
        self.button(actions, 'Back to reports', self.reload)
        self.button(actions, 'Sign out', self.sign_out)
        text = tk.Text(self.body, height=8, wrap='word', padx=10, pady=8)
        text.insert('end', 'Reported reason\n' + r['reason'] + '\n\n')
        text.insert('end', '\n'.join(filter(None, [detail['title'], detail['description'], *detail['questions']]))
                    if detail['available'] else 'The reported item is no longer available.')
        text.configure(state='disabled')
        text.pack(fill='both', expand=True)
        photo_actions = ttk.Frame(self.body)
        if detail['hasPhoto'] or detail['hasThumbnail']:
            photo_actions.pack(fill='x', pady=6)
        preview = ttk.Label(self.body)
        preview.pack()
        def photo(thumb):
            def show(raw):
                with Image.open(BytesIO(raw), formats=('JPEG',)) as picture:
                    picture.thumbnail((480, 230))
                    rendered = BytesIO()
                    picture.save(rendered, format="PNG")
                    self.image = tk.PhotoImage(data=rendered.getvalue())
                preview.configure(image=self.image)
            self.run(lambda: self.client.report(r['id'], '/photo' + ('?variant=THUMBNAIL' if thumb else ''), jpeg=True),
                     show, failed=lambda _: self.reload())
        if detail['hasPhoto']:
            self.button(photo_actions, 'View photo', lambda: photo(False))
        if detail['hasThumbnail']:
            self.button(photo_actions, 'View submitted thumbnail', lambda: photo(True))
        ttk.Separator(self.body, orient='horizontal').pack(fill='x', pady=(8, 0))
        choices = ttk.Frame(self.body, padding=(0, 10))
        choices.pack(fill='x')
        def decide(action, prompt):
            if messagebox.askyesno('Resolve report', prompt, parent=self.root):
                self.clear()
                def uncertain(_):
                    self.retry_queue()
                    self.status.set('Decision unconfirmed. Reload the queue to check its current state.')
                self.run(lambda: self.client.report(r['id'], method='PATCH', data={'action': action}),
                         lambda _: self.reload(), failed=uncertain)
        self.button(choices, 'Dismiss report', lambda: decide('DISMISS', 'Close this report and keep the item as it is?'))
        if detail['available']:
            label = {'ROUND': 'Remove round', 'TEMPLATE': 'Unpublish template', 'ACCOUNT': 'Suspend account', 'AVATAR': 'Remove profile photo'}[r['targetType']]
            prompt = label + ' and close this report?'
            if r['targetType'] == 'ACCOUNT':
                prompt = 'Suspend this account, remove its rounds, unpublish its public templates and disable its push devices?'
            self.button(choices, label, lambda: decide('REMOVE', prompt))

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
