import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Template, TemplateInput, TemplatesApi } from '@howuliking/api-client';
import { ResponseError } from '@howuliking/api-client';
import { newIdempotencyKey } from '@/api';

export type TemplateAttempt = {
  input: TemplateInput; key: string; saved?: TemplateInput; id?: string; everListed?: boolean; editRevision?: number; changedSinceCreate?: boolean; parent?: TemplateAttempt;
};

export class TemplateEditConflict extends Error {}

function sameQuestions(a: TemplateInput, b: TemplateInput) {
  return a.questions.length === b.questions.length && a.questions.every((prompt, i) => prompt === b.questions[i]);
}

function sameInput(a: TemplateInput, b: TemplateInput) {
  return a.name === b.name && a.visibility === b.visibility && a.description === b.description && a.sourceId === b.sourceId &&
    [...(a.tagIds ?? [])].sort().join() === [...(b.tagIds ?? [])].sort().join() && sameQuestions(a, b);
}

export async function createOrRetryTemplate(client: TemplatesApi, input: TemplateInput,
    attempt: { current: TemplateAttempt | null }, checkpoint?: () => Promise<void>): Promise<string> {
  // Never resend an uncertain public create after the owner has narrowed its audience.
  const pending = attempt.current;
  if (pending && !pending.id && pending.input.visibility !== input.visibility &&
      (pending.input.visibility === 'LISTED' || pending.input.visibility === 'LINK' && input.visibility !== 'LISTED')) {
    attempt.current = pending.parent ?? null;
  }
  const original = attempt.current;
  if (!original) return submitCreate(client, { input, key: newIdempotencyKey() }, attempt, checkpoint);
  // A lost response must be reconciled before we can apply subsequent edits.
  const id = original.id && original.saved ? original.id : await submitCreate(client, original, attempt, checkpoint);
  const saved = original.saved ?? original.input;
  const desired = original.parent?.id ? { ...input, sourceId: original.parent.id } : input;
  if (sameInput(saved, desired)) return id;
  if (original.everListed && !sameQuestions(saved, desired)) {
    const fork = { ...desired, sourceId: id };
    const edition = { input: fork, parent: original, key: newIdempotencyKey() };
    return submitCreate(client, edition, attempt, checkpoint);
  }
  if (original.changedSinceCreate) throw new TemplateEditConflict();
  const updated = await client.saveTemplate({ id, templateInput: desired, expectedRevision: original.editRevision });
  original.editRevision = updated?.editRevision;
  original.saved = desired;
  original.everListed = updated?.everListed ?? original.everListed;
  return id;
}

async function submitCreate(client: TemplatesApi, original: TemplateAttempt,
    attempt: { current: TemplateAttempt | null }, checkpoint?: () => Promise<void>) {
  const previous = attempt.current;
  attempt.current = original;
  try {
    await checkpoint?.();
  } catch (error) {
    // No POST started. Only a previously sent request may need replay on retry.
    attempt.current = previous;
    throw error;
  }
  try {
    const created = await client.createTemplate({ templateInput: original.input, idempotencyKey: original.key });
    original.id = created.id;
    original.saved = original.input;
    original.everListed = created.everListed;
    original.editRevision = created.editRevision;
    if (created.editRevision !== undefined) {
      const submitted = original.input;
      original.changedSinceCreate = !sameInput(
        { ...submitted, name: submitted.name.trim(), questions: submitted.questions.map(q => q.trim()),
          visibility: submitted.visibility ?? 'PRIVATE', sourceId: undefined, description: submitted.description ?? '' },
        { name: created.name, questions: created.questions, tagIds: created.tagIds, description: created.description ?? '',
          visibility: created.listed ? 'LISTED' : created.shareId ? 'LINK' : 'PRIVATE' },
      );
    }
    return created.id;
  } catch (error) {
    if (error instanceof ResponseError && [400, 403, 409, 422].includes(error.response.status)) {
      attempt.current = original.parent ?? null;
    }
    throw error;
  }
}

const copying = new Map<string, Promise<Template>>();

export function copyOrRetryTemplate(client: TemplatesApi, owner: string, shareId: string): Promise<Template> {
  const storageKey = `hul-template-copy:${owner}:${shareId}`;
  const pending = copying.get(storageKey);
  if (pending) return pending;
  async function copy() {
    // Keep only the retry key so an app restart after a committed POST can recover its ID.
    let key = await AsyncStorage.getItem(storageKey);
    if (!key) {
      key = newIdempotencyKey();
      await AsyncStorage.setItem(storageKey, key);
    }
    const template = await client.copyPublicTemplate({ shareId, idempotencyKey: key });
    await AsyncStorage.removeItem(storageKey);
    return template;
  }
  const result = copy().finally(() => copying.delete(storageKey));
  copying.set(storageKey, result);
  return result;
}
