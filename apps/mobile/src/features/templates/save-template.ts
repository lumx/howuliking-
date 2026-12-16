import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TemplateInput, TemplatesApi } from '@howuliking/api-client';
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
  return a.coverId === b.coverId && a.name === b.name && a.visibility === b.visibility && a.description === b.description && a.sourceId === b.sourceId &&
    [...(a.tagIds ?? [])].sort().join() === [...(b.tagIds ?? [])].sort().join() && sameQuestions(a, b);
}

export async function createOrRetryTemplate(client: TemplatesApi, input: TemplateInput,
    attempt: { current: TemplateAttempt | null }): Promise<string> {
  const original = attempt.current ??= { input, key: newIdempotencyKey() };
  if (!original.id || !original.saved) {
    // Recover the committed snapshot before applying edits made after a lost response.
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
          { coverId: created.coverId, name: created.name, questions: created.questions, tagIds: created.tagIds, description: created.description ?? '',
            visibility: created.listed ? 'LISTED' : created.shareId ? 'LINK' : 'PRIVATE' },
        );
      }
    } catch (error) {
      if (error instanceof ResponseError && [400, 403, 409, 422].includes(error.response.status)) {
        attempt.current = original.parent ?? null;
      }
      throw error;
    }
  }
  const desired = original.parent?.id ? { ...input, sourceId: original.parent.id } : input;
  if (sameInput(original.saved, desired)) return original.id;
  if (original.everListed && !sameQuestions(original.saved, desired)) {
    const fork = { ...desired, sourceId: original.id };
    attempt.current = { input: fork, parent: original, key: newIdempotencyKey() };
    return createOrRetryTemplate(client, fork, attempt);
  }
  if (original.changedSinceCreate) throw new TemplateEditConflict();
  const templateInput = original.saved.coverId && !desired.coverId ? { ...desired, removeCover: true } : desired;
  const updated = await client.saveTemplate({ id: original.id, templateInput, expectedRevision: original.editRevision });
  original.editRevision = updated?.editRevision;
  original.saved = desired;
  original.everListed = updated?.everListed ?? original.everListed;
  return original.id;
}

const copying = new Map<string, Promise<string>>();

export function copyOrRetryTemplate(client: TemplatesApi, owner: string, shareId: string): Promise<string> {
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
    return template.id;
  }
  const result = copy().finally(() => copying.delete(storageKey));
  copying.set(storageKey, result);
  return result;
}
