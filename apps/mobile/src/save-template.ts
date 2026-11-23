import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TemplateInput, TemplatesApi } from '@howuliking/api-client';
import { ResponseError } from '@howuliking/api-client';
import { newIdempotencyKey } from './api';

export type TemplateAttempt = { input: TemplateInput; key: string; saved?: TemplateInput };

export async function createOrRetryTemplate(client: TemplatesApi, input: TemplateInput,
    attempt: { current: TemplateAttempt | null }) {
  const sameInput = (previous: TemplateInput) => previous.name === input.name &&
    previous.questions.length === input.questions.length &&
    previous.questions.every((prompt, index) => prompt === input.questions[index]);
  if (attempt.current?.saved && sameInput(attempt.current.saved)) return;
  if (!attempt.current || attempt.current.saved) {
    attempt.current = { input, key: newIdempotencyKey() };
  }
  const original = attempt.current;
  // A lost POST response can precede an edit. Recover its ID before applying the edit.
  let created;
  try {
    created = await client.createTemplate({ templateInput: original.input, idempotencyKey: original.key });
  } catch (error) {
    if (error instanceof ResponseError && [400, 422].includes(error.response.status)) attempt.current = null;
    throw error;
  }
  if (!sameInput(original.input)) await client.saveTemplate({ id: created.id, templateInput: input });
  original.saved = input;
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
