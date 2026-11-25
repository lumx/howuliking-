import { Directory, File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { DiscoveryApi, ResponseError, type PublicTemplate } from '@howuliking/api-client';
import { createApiConfiguration, type Template } from './api';

export type PhoneTemplate = Template & { phone: true; builtIn: false; pendingReceipt?: boolean };
type Snapshot = { title: string; description?: string; tagIds?: string[]; questions: { prompt: string }[] };

export function sameSnapshot(a: Snapshot, b: Snapshot) {
  return a.title === b.title && (a.description ?? '') === (b.description ?? '') &&
    [...(a.tagIds ?? [])].sort().join() === [...(b.tagIds ?? [])].sort().join() &&
    a.questions.length === b.questions.length && a.questions.every((q, i) => q.prompt === b.questions[i].prompt);
}

export function matchesPublicSnapshot(saved: Snapshot, source: PublicTemplate) {
  return sameSnapshot(saved, { title: source.name, description: source.listing?.description,
    tagIds: source.listing?.tagIds, questions: source.questions.map(prompt => ({ prompt })) });
}

const safeId = /^[a-zA-Z0-9-]{1,100}$/;
function directory(owner: string) {
  if (!safeId.test(owner)) throw new Error('Invalid library account');
  return new Directory(Paths.document, 'templates', owner);
}
function file(owner: string, id: string) {
  if (!safeId.test(id)) throw new Error('Invalid template ID');
  return new File(directory(owner), id + '.json');
}

export function phoneTemplates(owner: string): PhoneTemplate[] {
  const dir = directory(owner);
  if (!dir.exists) return [];
  return dir.list().filter((item): item is File => item instanceof File && item.name.endsWith('.json'))
    .map(item => JSON.parse(item.textSync()) as PhoneTemplate);
}

export function phoneTemplate(owner: string, id: string): PhoneTemplate | undefined {
  const entry = file(owner, id);
  return entry.exists ? JSON.parse(entry.textSync()) as PhoneTemplate : undefined;
}

export function writePhoneTemplate(owner: string, item: PhoneTemplate) {
  const dir = directory(owner);
  dir.create({ intermediates: true, idempotent: true });
  // Recover a completed write even if the app was stopped while replacing the previous file.
  const entry = file(owner, item.id);
  const pending = new File(dir, item.id + '.pending');
  pending.writeSync(JSON.stringify(item));
  if (entry.exists) entry.delete();
  pending.rename(entry.name);
}

export function recoverPhoneTemplates(owner: string) {
  const dir = directory(owner);
  if (!dir.exists) return;
  for (const item of dir.list()) {
    if (!(item instanceof File) || !item.name.endsWith('.pending')) continue;
    const id = item.name.slice(0, -8);
    const entry = file(owner, id);
    let previous: PhoneTemplate;
    try { previous = JSON.parse(item.textSync()) as PhoneTemplate; }
    catch { item.delete(); continue; }
    if (!previous || previous.id !== id || !Array.isArray(previous.questions)) { item.delete(); continue; }
    if (entry.exists) entry.delete();
    item.rename(id + '.json');
  }
}

export function deletePhoneTemplate(owner: string, id: string) {
  const entry = file(owner, id);
  if (entry.exists) entry.delete();
}

export function clearPhoneTemplates(owner: string) {
  const dir = directory(owner);
  if (dir.exists) dir.delete();
}

export async function syncReceipt(owner: string, sessionId: string, item: PhoneTemplate) {
  if (!item.pendingReceipt || !item.sourceShareId) return;
  try { await new DiscoveryApi(createApiConfiguration({ sessionId })).recordTemplateSave({ shareId: item.sourceShareId }); }
  catch (cause) {
    // Revoked links cannot receive a new receipt. The saved snapshot still belongs to this account.
    if (!(cause instanceof ResponseError && cause.response.status === 404)) throw cause;
  }
  const current = phoneTemplate(owner, item.id);
  if (current?.sourceShareId === item.sourceShareId) writePhoneTemplate(owner, { ...current, pendingReceipt: false });
}

export async function savePhoneCopy(owner: string, sessionId: string, source: PublicTemplate) {
  const listing = source.listing;
  if (!listing) throw new Error('Open this template again.');
  recoverPhoneTemplates(owner);
  let item = phoneTemplates(owner).find(t => t.borrowed && t.sourceId === listing.id && matchesPublicSnapshot(t, source));
  if (!item) {
    const id = 'phone-' + randomUUID();
    item = { id, phone: true, builtIn: false, borrowed: true, sourceId: listing.id, sourceShareId: source.shareId,
      pendingReceipt: true, title: source.name, description: listing.description, tagIds: listing.tagIds,
      questions: source.questions.map((prompt, position) => ({ id: id + '-' + position, position, prompt })) };
    writePhoneTemplate(owner, item);
  } else if (item.sourceShareId !== source.shareId) {
    item = { ...item, sourceShareId: source.shareId, pendingReceipt: true };
    writePhoneTemplate(owner, item);
  }
  // Offline receipt delivery never prevents use of the saved questions.
  await syncReceipt(owner, sessionId, item).catch(() => {});
  return item.id;
}
