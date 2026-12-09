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

function readEntry(entry: File, id: string): PhoneTemplate | undefined {
  try {
    const item = JSON.parse(entry.textSync()) as Partial<PhoneTemplate> | null;
    if (!item || item.id !== id || item.phone !== true || item.builtIn !== false || typeof item.title !== 'string'
        || !Array.isArray(item.questions) || !item.questions.every(q =>
          q && typeof q.id === 'string' && typeof q.prompt === 'string' && Number.isInteger(q.position))
        || (item.tagIds != null && !(Array.isArray(item.tagIds) && item.tagIds.every(t => typeof t === 'string')))
        || ![item.description, item.sourceId, item.sourceShareId].every(v => v == null || typeof v === 'string')) return;
    return item as PhoneTemplate;
  } catch { return undefined; }
}

export function phoneTemplate(owner: string, id: string): PhoneTemplate | undefined {
  if (!safeId.test(id)) return;
  const dir = directory(owner);
  const entry = file(owner, id);
  const pending = new File(dir, id + '.pending');
  if (pending.exists) {
    const recovered = readEntry(pending, id);
    if (recovered) {
      if (entry.exists) entry.delete();
      pending.rename(id + '.json');
      return recovered;
    }
  }
  return entry.exists ? readEntry(entry, id) : undefined;
}

export function readPhoneLibrary(owner: string) {
  const items: PhoneTemplate[] = [];
  const unreadable: string[] = [];
  const dir = directory(owner);
  if (dir.exists) {
    const ids = new Set<string>();
    for (const item of dir.list()) {
      if (item instanceof File && /\.(json|pending)$/.test(item.name)) ids.add(item.name.slice(0, item.name.lastIndexOf('.')));
    }
    for (const id of ids) {
      try {
        const entry = phoneTemplate(owner, id);
        if (entry) { items.push(entry); continue; }
      } catch { /* A single file can also fail during journal recovery. */ }
      unreadable.push(id);
    }
  }
  return { items, unreadable };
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

export function deletePhoneTemplate(owner: string, id: string) {
  const entry = file(owner, id);
  const pending = new File(directory(owner), id + '.pending');
  if (pending.exists) pending.delete();
  if (entry.exists) entry.delete();
}

export function clearPhoneTemplates(owner: string) {
  const dir = directory(owner);
  if (dir.exists) dir.delete();
}

export async function syncReceipt(owner: string, sessionId: string, item: PhoneTemplate, confirmation?: { signal: AbortSignal }) {
  if (!item.sourceShareId || (!item.pendingReceipt && !confirmation)) return;
  try { await new DiscoveryApi(createApiConfiguration({ sessionId })).recordTemplateSave({ shareId: item.sourceShareId }, confirmation); }
  catch (cause) {
    // Revoked links cannot receive a new receipt. The saved snapshot still belongs to this account.
    if (confirmation || !(cause instanceof ResponseError && cause.response.status === 404)) throw cause;
  }
  const current = phoneTemplate(owner, item.id);
  if (current?.sourceShareId === item.sourceShareId) writePhoneTemplate(owner, { ...current, pendingReceipt: false });
}

export function savePhoneSnapshot(owner: string, source: PublicTemplate) {
  const listing = source.listing;
  if (!listing) throw new Error('Open this template again.');
  let item = readPhoneLibrary(owner).items.find(t => t.borrowed && t.sourceId === listing.id && matchesPublicSnapshot(t, source));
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
  return item;
}

export async function savePhoneCopy(owner: string, sessionId: string, source: PublicTemplate) {
  const item = savePhoneSnapshot(owner, source);
  // Offline receipt delivery never prevents use of the saved questions.
  await syncReceipt(owner, sessionId, item).catch(() => {});
  return item.id;
}
