import { encryptedStorage } from '@/secure-local-storage';
import type { TemplateAttempt } from '../save-template';
import type { TemplateDraft } from './model';

export type TemplateRecovery = { draft: TemplateDraft; attempt: TemplateAttempt | null };
const draftPrefix = (owner: string) => 'hul-template-draft:v1:' + encodeURIComponent(owner) + ':';

export function storeDraft(owner: string, id: string, value: TemplateRecovery) {
  // TemplateInput.tagIds is a Set. Preserve it when replaying an uncertain create.
  return encryptedStorage.setItem(draftPrefix(owner) + id, JSON.stringify(value,
    (_, item) => item instanceof Set ? [...item] : item));
}

export function forgetDraft(owner: string, id: string) {
  return encryptedStorage.removeItem(draftPrefix(owner) + id);
}

async function draftKeys(owner: string) {
  const prefix = draftPrefix(owner);
  return (await encryptedStorage.getAllKeys()).filter(key => key.startsWith(prefix));
}

export async function clearTemplateDrafts(owner: string) {
  await Promise.all((await draftKeys(owner)).map(key => encryptedStorage.removeItem(key)));
}

export async function recoverDrafts(owner: string) {
  const prefix = draftPrefix(owner);
  const keys = await draftKeys(owner);
  const result: (TemplateRecovery & { id: string })[] = [];
  let failed = false;
  for (const key of keys) {
    try {
      const raw = await encryptedStorage.getItem(key);
      if (!raw) continue;
      const { draft, attempt } = JSON.parse(raw) as TemplateRecovery;
      if (typeof draft.title !== 'string' || typeof draft.description !== 'string' ||
          !Array.isArray(draft.tags) || !draft.tags.every(tag => typeof tag === 'string') ||
          !['PHONE', 'PRIVATE', 'LINK', 'LISTED'].includes(draft.destination) ||
          !Array.isArray(draft.questions) || !draft.questions.every(q =>
            typeof q.prompt === 'string' && typeof q.id === 'string')) {
        failed = true;
        continue;
      }
      for (let cursor = attempt; cursor; cursor = cursor.parent ?? null) {
        if (!cursor.input || typeof cursor.key !== 'string' || !cursor.key) throw new Error('Invalid template retry');
        for (const input of [cursor.input, cursor.saved]) {
          if (!input) continue;
          if (typeof input.name !== 'string' || !Array.isArray(input.questions) ||
              !input.questions.every(prompt => typeof prompt === 'string')) throw new Error('Invalid template input');
          if (input.tagIds != null) {
            if (!Array.isArray(input.tagIds) || !input.tagIds.every(tag => typeof tag === 'string')) {
              throw new Error('Invalid template tags');
            }
            input.tagIds = new Set(input.tagIds);
          }
        }
      }
      result.push({ draft, attempt, id: key.slice(prefix.length) });
    } catch { failed = true; }
  }
  return { result, failed };
}
