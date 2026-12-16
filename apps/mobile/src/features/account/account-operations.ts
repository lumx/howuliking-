import type { RefObject } from 'react';
import { ResponseError } from '@howuliking/api-client';
import { api, type Person } from '@/api';
import { AuthError, CodeVerificationError, exchangeSessionToken, getFlow, postFlow, providerError,
  type AuthJson, type KratosSession } from '@/auth-flow';
import type { FlowRef, SessionScope, SessionContextValue } from '@/session-state';
import { demoMode, demoStore } from '@/demo-runtime';
import { clearDeletedPushDevices } from '@/push';
import { isReviewAddress, validReviewPassword } from '@/store-review';
import { clearPhoneTemplates } from '@/features/templates/phone-templates';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { encryptedStorage } from '@/secure-local-storage';
import { inviteStoragePrefix } from '@/features/rounds/pending-invites';
import { roundCelebrationStoragePrefix } from '@/features/voting/round-celebration';
import { clearPendingBallots } from '@/features/voting/pending-ballot';
import { pendingGroupAttempts } from '@/group-attempt';
import { reportStoragePrefix } from '@/report-submission';
import { clearPendingRoundUpload, clearRoundDraft, roundReceiptStorageKey } from '@/features/rounds/round-draft';

export type EmailChangeFlow = FlowRef & { nextEmail: string; settingsAttempted?: boolean };
export type EmailVerificationFlow = FlowRef & { checkBeforeRetry?: boolean; codeAccepted?: boolean };
export type DeletionFlow = FlowRef & { freshSession?: KratosSession };

async function verifyRefreshCode(flow: FlowRef, code: string, opaqueToken: string) {
  if (flow.verifiedToken) return flow.verifiedToken;
  const review = isReviewAddress(flow.email);
  const payload = review ? { method: 'password', identifier: flow.email, password: code }
    : { method: 'code', identifier: flow.email, code };
  const { response, body } = await postFlow(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, payload, opaqueToken);
  if (!response.ok || typeof body.session_token !== 'string') {
    if ([400, 404, 410, 422].includes(response.status)) {
      if (review) throw new CodeVerificationError('Check your reviewer password or restart verification.', false, true);
      throw new CodeVerificationError('That code is invalid or expired. Check it or request a new code.', false, true);
    }
    throw providerError(response, body);
  }
  flow.verifiedToken = body.session_token;
  return flow.verifiedToken;
}

export async function submitCodeChallenge(path: string, payload: AuthJson, sessionToken?: string, genericLogin = false) {
  const { response, body } = await postFlow(path, payload, sessionToken);
  if (response.ok) return body;
  // Kratos deliberately returns 400/state=sent_email after dispatching a
  // code. Login also treats account-not-found responses generically so the
  // mobile UI cannot enumerate accounts.
  if (response.status === 400 && body.state === 'sent_email') return body;
  if (genericLogin && [400, 404, 422].includes(response.status)) return body;
  throw providerError(response, body);
}

type Operations = Pick<SessionContextValue, 'requestEmailChange' | 'resendEmailVerification' | 'verifyEmailChange'
  | 'requestDeletionCode' | 'requestExportCode' | 'verifyAndRequestExport' | 'verifyAndDelete'>;

export function accountOperations({
  user, sessionId, email, scope, latestSession, emailCurrentFlow, emailVerificationFlow, deletionFlow, exportFlow,
  requireCurrent, applySessionRef, changeAuthSession, updateView, signOut,
}: {
  user: Person | null;
  sessionId?: string;
  email?: string;
  scope: RefObject<SessionScope | null>;
  latestSession: RefObject<KratosSession | undefined>;
  emailCurrentFlow: RefObject<EmailChangeFlow | undefined>;
  emailVerificationFlow: RefObject<EmailVerificationFlow | undefined>;
  deletionFlow: RefObject<DeletionFlow | undefined>;
  exportFlow: RefObject<DeletionFlow | undefined>;
  requireCurrent: (expected: SessionScope | null) => SessionScope;
  applySessionRef: RefObject<((session: KratosSession) => Promise<SessionScope | null>) | undefined>;
  changeAuthSession: <T>(change: () => Promise<T>) => Promise<T>;
  updateView: (fields: { email: string; needsEmailVerification: boolean }) => void;
  signOut: (expected: SessionScope | null, deleted: boolean) => Promise<void>;
}): Operations {
  async function requestPrivacyCode(target: typeof deletionFlow, purpose?: 'gdpr-data-download') {
    if (demoMode) return;
    const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
    const current = latestSession.current;
    if (!current || !email) throw new Error('Your session expired. Sign in again.');
    const path = '/self-service/login/api?refresh=true';
    const flow = await getFlow(purpose ? `${path}&purpose=${purpose}` : path, current.opaqueToken);
    requireCurrent(expected);
    if (isReviewAddress(email)) {
      if (purpose) throw new Error('Review accounts have no delivery inbox.');
      if (flow.refresh !== true) throw new Error('Your session expired. Sign in again.');
      target.current = { id: flow.id, email };
      return;
    }
    if (purpose && flow.refresh !== true) throw new Error('Your session expired. Sign in again.');
    await submitCodeChallenge(`/self-service/login?flow=${encodeURIComponent(flow.id)}`,
      { method: 'code', identifier: email.toLowerCase() }, current.opaqueToken);
    requireCurrent(expected);
    target.current = { id: flow.id, email: email.toLowerCase() };
  }

  return {
    async requestEmailChange(nextEmail) {
      if (isReviewAddress(email) || isReviewAddress(nextEmail)) throw new Error('Review addresses cannot be changed.');
      const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
      const current = latestSession.current;
      if (!current || !email) throw new Error('Your session expired. Sign in again.');
      const address = nextEmail.trim().toLowerCase();
      const flow = await getFlow('/self-service/login/api?refresh=true', current.opaqueToken);
      await submitCodeChallenge(`/self-service/login?flow=${encodeURIComponent(flow.id)}`, { method: 'code', identifier: email.toLowerCase() }, current.opaqueToken);
      requireCurrent(expected);
      emailCurrentFlow.current = { id: flow.id, email: email.toLowerCase(), nextEmail: address };
    },
    async resendEmailVerification(address) {
      const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
      const current = latestSession.current;
      const normalized = address.trim().toLowerCase();
      if (!current || (emailVerificationFlow.current?.email !== normalized &&
          !(current.needsEmailVerification && current.email === normalized))) {
        throw new Error('Reopen Settings to check your current email address.');
      }
      const flow = await getFlow('/self-service/verification/api', current.opaqueToken);
      await submitCodeChallenge(`/self-service/verification?flow=${encodeURIComponent(flow.id)}`,
        { method: 'code', email: normalized }, current.opaqueToken);
      requireCurrent(expected);
      emailVerificationFlow.current = { id: flow.id, email: normalized };
    },
    async verifyEmailChange(address, code, phase) {
      if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
      const expected = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
      const normalized = address.trim().toLowerCase();
      const current = latestSession.current;
      if (!current) throw new Error('Your session expired. Sign in again.');
      if (phase === 'current') {
        const change = emailCurrentFlow.current;
        if (change?.email !== normalized) throw new CodeVerificationError('Request a new code for your current email.');
        const token = await verifyRefreshCode(change, code, current.opaqueToken);
        try {
          requireCurrent(expected);
          if (emailCurrentFlow.current !== change) throw new CodeVerificationError('Your email change request changed. Request a new code.');
          const refreshed = await exchangeSessionToken(token);
          if (refreshed.accountId !== current.accountId) {
            emailCurrentFlow.current = undefined;
            throw new CodeVerificationError('Use the code for the account you are signed in to.', false, true);
          }
          const activeScope = await changeAuthSession(async () => {
            requireCurrent(expected);
            return await applySessionRef.current?.(refreshed) ?? null;
          });
          requireCurrent(activeScope);
          if (change.settingsAttempted && refreshed.email === change.nextEmail) {
            emailCurrentFlow.current = undefined;
            return 'request-new-code';
          }
          const settings = await getFlow('/self-service/settings/api', refreshed.opaqueToken);
          requireCurrent(activeScope);
          change.settingsAttempted = true;
          const result = await postFlow(`/self-service/settings?flow=${encodeURIComponent(settings.id)}`, {
            method: 'profile', traits: { email: change.nextEmail },
          }, refreshed.opaqueToken);
          if (!result.response.ok) throw providerError(result.response, result.body);
          requireCurrent(activeScope);
          latestSession.current = { ...refreshed, email: change.nextEmail, needsEmailVerification: true };
          updateView({ email: change.nextEmail, needsEmailVerification: true });
          emailCurrentFlow.current = undefined;
          const verification = result.body.continue_with?.find((item: AuthJson) =>
            item.action === 'show_verification_ui' && item.flow?.verifiable_address === change.nextEmail)?.flow;
          emailVerificationFlow.current = typeof verification?.id === 'string'
            ? { id: verification.id, email: change.nextEmail } : undefined;
          return emailVerificationFlow.current ? 'verified' : 'request-new-code';
        } catch (cause) {
          if (cause instanceof CodeVerificationError) throw cause;
          if (cause instanceof AuthError && [401, 403].includes(cause.status)) {
            if (emailCurrentFlow.current === change) emailCurrentFlow.current = undefined;
            throw new CodeVerificationError('This verification session expired. Request a new code.');
          }
          if (emailCurrentFlow.current !== change) throw new Error('Your account changed. Reopen Settings and try again.');
          throw new CodeVerificationError('Your code was accepted. Continue when your connection is ready.', true);
        }
      }
      const flow = emailVerificationFlow.current;
      if (!flow || flow.email !== normalized) return 'request-new-code';
      const resumeVerification = () => new CodeVerificationError('Your code was accepted. Continue when your connection is ready.', true);
      let updated: KratosSession | undefined;
      if (flow.checkBeforeRetry) {
        try {
          updated = await exchangeSessionToken(current.opaqueToken);
        } catch (cause) {
          if (flow.codeAccepted && !(cause instanceof AuthError && [401, 403].includes(cause.status))) throw resumeVerification();
          throw cause;
        }
      }
      requireCurrent(expected);
      if (!flow.codeAccepted && (updated?.email !== normalized || updated.needsEmailVerification)) {
        flow.checkBeforeRetry = true;
        const { response, body } = await postFlow(`/self-service/verification?flow=${encodeURIComponent(flow.id)}`, {
          method: 'code', code,
        }, current.opaqueToken);
        if (response.status < 500) flow.checkBeforeRetry = false;
        if (!response.ok) {
          if ([400, 404, 410, 422].includes(response.status)) return 'invalid';
          throw providerError(response, body);
        }
        if (body.state !== 'passed_challenge') return 'invalid';
        flow.checkBeforeRetry = true;
        flow.codeAccepted = true;
        try {
          updated = await exchangeSessionToken(current.opaqueToken);
        } catch {
          throw resumeVerification();
        }
      }
      if (!updated || updated.accountId !== current.accountId || updated.email !== normalized || updated.needsEmailVerification) {
        if (flow.codeAccepted) throw resumeVerification();
        return 'invalid';
      }
      try {
        await changeAuthSession(async () => {
          requireCurrent(expected);
          if (emailVerificationFlow.current !== flow) throw new Error('Verification changed.');
          requireCurrent(await applySessionRef.current?.(updated) ?? null);
          emailVerificationFlow.current = undefined;
        });
      } catch {
        throw resumeVerification();
      }
      return 'verified';
    },
    requestDeletionCode: () => requestPrivacyCode(deletionFlow),
    requestExportCode: () => requestPrivacyCode(exportFlow, 'gdpr-data-download'),
    async verifyAndRequestExport(code) {
      const currentScope = requireCurrent(scope.current?.id === sessionId ? scope.current : null);
      const current = latestSession.current;
      const flow = exportFlow.current;
      if (!current || !email || !flow || flow.email !== email.toLowerCase()) {
        throw new CodeVerificationError('Request a new email code.');
      }
      if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
      const token = await verifyRefreshCode(flow, code, current.opaqueToken);
      try {
        const fresh = flow.freshSession ?? await exchangeSessionToken(token);
        requireCurrent(currentScope);
        if (exportFlow.current !== flow || fresh.accountId !== currentScope.accountId) {
          throw new CodeVerificationError('Use the code for the account requesting the download.', false, true);
        }
        flow.freshSession = fresh;
        const result = await api.requestDataExport(currentScope.id, fresh.accessToken);
        requireCurrent(currentScope);
        if (exportFlow.current === flow) exportFlow.current = undefined;
        return result;
      } catch (cause) {
        if (cause instanceof CodeVerificationError) throw cause;
        const status = cause instanceof AuthError ? cause.status : cause instanceof ResponseError ? cause.response.status : 0;
        if (cause instanceof ResponseError && status === 429) {
          exportFlow.current = undefined;
          throw cause;
        }
        if (status === 401 || status === 403) {
          exportFlow.current = undefined;
          throw new CodeVerificationError('This verification session expired. Request a new code.');
        }
        throw new CodeVerificationError('Couldn’t confirm the request. Try again when you’re connected.', true);
      }
    },
    async verifyAndDelete(code) {
      if (!user) throw new Error('Your session expired. Sign in again.');
      let deletedScope = scope.current;
      if (!demoMode) {
        const currentSession = latestSession.current;
        const currentScope = scope.current;
        const flow = deletionFlow.current;
        if (!email || !sessionId || !currentSession || !currentScope || currentScope.id !== sessionId) {
          throw new Error('Your session expired. Sign in again.');
        }
        if (!flow || flow.email !== email.toLowerCase()) throw new CodeVerificationError(isReviewAddress(email) ? 'Restart verification.' : 'Request a new deletion code.');
        if (isReviewAddress(email)) {
          if (!validReviewPassword(code)) throw new Error('Enter the reviewer password.');
        } else if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit code.');
        const token = await verifyRefreshCode(flow, code, currentSession.opaqueToken);
        try {
          requireCurrent(currentScope);
          if (deletionFlow.current !== flow) throw new CodeVerificationError('Your deletion request changed. Request a new code.');
          const fresh = flow.freshSession && flow.freshSession.expiresAt > Date.now() / 1000
            ? flow.freshSession : await exchangeSessionToken(token);
          if (fresh.accountId !== user.id || currentScope.accountId !== user.id) {
            deletionFlow.current = undefined;
            throw new CodeVerificationError('Use the code for the account you want to delete.', false, true);
          }
          flow.freshSession = fresh;
          await clearPendingBallots(currentScope.accountId);
          requireCurrent(currentScope);
          await api.deleteAccount(currentScope.id, fresh.accessToken);
        } catch (cause) {
          if (cause instanceof CodeVerificationError) throw cause;
          if (deletionFlow.current !== flow) throw new Error('Your account changed. Reopen Settings and try again.');
          if ((cause instanceof AuthError || cause instanceof ResponseError) &&
              [401, 403].includes(cause instanceof AuthError ? cause.status : cause.response.status)) {
            deletionFlow.current = undefined;
            throw new CodeVerificationError(isReviewAddress(email) ? 'Restart verification.' : 'This verification session expired. Request a new code.');
          }
          throw new CodeVerificationError('Couldn’t confirm account deletion. Try again when you’re connected.', true);
        }
        deletedScope = currentScope;
        deletionFlow.current = undefined;
      }
      try {
        await Promise.all([
          ...(demoMode ? [demoStore.deleteAccount().then(async () => {
            const { clearDemoRoundPhotos } = await import('@/demo-photos');
            clearDemoRoundPhotos();
          })] : []),
          clearDeletedPushDevices(user.id),
          clearPendingRoundUpload(user.id),
          clearRoundDraft(user.id),
          encryptedStorage.removeItem(roundReceiptStorageKey(user.id)),
          pendingGroupAttempts.clear(user.id),
          clearPhoneTemplates(user.id),
          AsyncStorage.getAllKeys().then((keys) =>
            AsyncStorage.multiRemove(keys.filter((key) => key.startsWith(inviteStoragePrefix(user.id))
              || key.startsWith(roundCelebrationStoragePrefix(user.id))
              || key.startsWith(reportStoragePrefix(user.id))))),
        ]);
      } finally {
        await signOut(deletedScope, true);
      }
    },
  };
}
