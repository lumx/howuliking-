import { Directory, File, Paths } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { DiscoveryApi, ResponseError, type PublicTemplate } from '@howuliking/api-client';
import { createApiConfiguration, type Template } from '@/api';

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

function parseEntry(contents: string, id: string): PhoneTemplate | undefined {
  const item = JSON.parse(contents) as Partial<PhoneTemplate> | null;
  if (!item || item.id !== id || item.phone !== true || item.builtIn !== false || typeof item.title !== 'string'
      || !Array.isArray(item.questions) || !item.questions.every(q =>
        q && typeof q.id === 'string' && typeof q.prompt === 'string' && Number.isInteger(q.position))
      || (item.tagIds != null && !(Array.isArray(item.tagIds) && item.tagIds.every(t => typeof t === 'string')))
      || ![item.description, item.sourceId, item.sourceShareId].every(v => v == null || typeof v === 'string')) return;
  if (typeof item.localCover !== 'string' || item.localCover.length > 132_000 ||
      !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(item.localCover)) delete item.localCover;
  delete item.coverId;
  return item as PhoneTemplate;
}

function readEntry(entry: File, id: string): PhoneTemplate | undefined {
  try { return parseEntry(entry.textSync(), id); }
  catch { return undefined; }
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

function phoneLibraryFiles(owner: string) {
  const files = new Map<string, File>();
  const dir = directory(owner);
  if (!dir.exists) return files;
  for (const entry of dir.list()) {
    if (!(entry instanceof File)) continue;
    const name = entry.name;
    if (!/\.(json|pending)$/.test(name)) continue;
    const id = name.slice(0, name.lastIndexOf('.'));
    if (!files.has(id) || name.endsWith('.pending')) files.set(id, entry);
  }
  return files;
}

export function readPhoneLibrary(owner: string) {
  const items: PhoneTemplate[] = [];
  const unreadable: string[] = [];
  for (const [id, file] of phoneLibraryFiles(owner)) {
    try {
      const item = safeId.test(id) ? (file.name.endsWith('.pending') ? phoneTemplate(owner, id) : readEntry(file, id)) : undefined;
      if (item) { items.push(item); continue; }
    } catch { /* A single file can also fail during journal recovery. */ }
    unreadable.push(id);
  }
  return { items, unreadable };
}

export async function loadPhoneLibrary(owner: string, signal: AbortSignal) {
  if (signal.aborted) return;
  const items: PhoneTemplate[] = [];
  const unreadable: string[] = [];
  for (const [id, file] of phoneLibraryFiles(owner)) {
    let item: PhoneTemplate | undefined;
    if (safeId.test(id)) {
      try {
        // Keep recovery atomic. Completed files can be read on the native I/O queue.
        item = file.name.endsWith('.pending') ? phoneTemplate(owner, id) : parseEntry(await file.text(), id);
      } catch { /* Report the unreadable entry alongside the healthy copies. */ }
    }
    if (signal.aborted) return;
    if (item) items.push(item);
    else unreadable.push(id);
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
