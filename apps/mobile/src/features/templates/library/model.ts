import { TemplatesApi } from '@howuliking/api-client';
import { type QuestionDraft } from '@/features/rounds/question-draft';
import { apiBaseUrl, createApiConfiguration, type Template } from '@/api';

export class TemplateBackupError extends Error {}
export const retryAfterBackup = 'Your template hasn’t been saved. Try saving again.';

export type TemplateRow = Template & { builtIn: boolean; alsoOnline?: boolean };
export type Destination = 'PHONE' | 'PRIVATE' | 'LINK' | 'LISTED';
export type TemplateDraft = QuestionDraft & { original?: TemplateRow; title: string; description: string; tags: string[]; destination: Destination; sourceId?: string; conflictSourceId?: string };
export type PreviewState = { mode: 'library'; id: string } | {
  mode: 'saved' | 'latest'; id: string; item?: TemplateRow; error?: string; retryable?: boolean;
};
export const destinations = [
  { key: 'PHONE', label: 'On this phone', detail: 'Available on this phone only.' }, { key: 'PRIVATE', label: 'Private online', detail: 'Only you, across your signed-in devices.' },
  { key: 'LINK', label: 'Anyone signed in with the link', detail: 'Hidden from Discover.' }, { key: 'LISTED', label: 'Public in Discover', detail: 'Anyone signed in can find and use this template.' },
] as const;
export const tabs = [{ key: 'mine', label: 'My templates' }, { key: 'discover', label: 'Discover' }, { key: 'favourites', label: 'Favourites' }] as const;
export const emptyDraft: TemplateDraft = { title: '', description: '', tags: [], destination: 'PHONE', questions: [] };
export function libraryStatus(item: TemplateRow) {
  const storage = item.alsoOnline ? 'On this phone and private online' : item.phone ? 'On this phone' : item.listed ? 'Public in Discover' : item.isPublic ? 'Link access' : 'Private online';
  return item.borrowed ? 'Saved copy · ' + storage : storage;
}

export function libraryDetail(item: TemplateRow, search: string, selecting = false) {
  const count = item.questions.length;
  const status = selecting && item.alsoOnline ? 'Remove phone copy · Private online copy stays' : libraryStatus(item);
  const summary = `${count} ${count === 1 ? 'question' : 'questions'} · ${status}`;
  const needle = search.trim().toLowerCase();
  if (!needle || item.title.toLowerCase().includes(needle)) return summary;
  const match = item.questions.find(q => q.prompt.toLowerCase().includes(needle));
  return match ? `${summary}\n“${match.prompt}”` : summary;
}

export function deletionNotice(items: TemplateRow[]) {
  const copies = items.filter(item => item.alsoOnline).length;
  const deleted = items.length - copies;
  return [
    deleted === 1 ? 'Template deleted.' : deleted && `${deleted} templates deleted.`,
    copies === 1 ? 'Phone copy removed. Your private online copy is still available.'
      : copies && `${copies} phone copies removed. Your private online copies are still available.`,
  ].filter(Boolean).join(' ');
}

export function deletionMessage(items: TemplateRow[]) {
  return [
    items.map(item => `“${item.title}” · ${libraryStatus(item)}`).join('\n'),
    items.some(item => item.isPublic) && 'Public links to deleted templates will stop working.',
    items.some(item => item.alsoOnline) && (items.length === 1
      ? 'Your private online copy will stay in My templates.'
      : 'Only the phone copy of each synced template will be removed. Private online copies will stay in My templates.'),
    'Existing rounds keep their questions.',
  ].filter(Boolean).join('\n\n');
}

export function templateClient(sessionId?: string) {
  return new TemplatesApi(createApiConfiguration({ sessionId }));
}

export function shareUrl(shareId: string) {
  return `${apiBaseUrl.replace(/\/$/, '')}/t/${shareId}`;
}
