import { TemplatesApi } from '@howuliking/api-client';
import { type QuestionDraft } from '@/features/rounds/question-draft';
import { apiBaseUrl, createApiConfiguration, type Template } from '@/api';

export type TemplateRow = Template & { builtIn: boolean; alsoOnline?: boolean };
export type Destination = 'PHONE' | 'PRIVATE' | 'LINK' | 'LISTED';
export type TemplateDraft = QuestionDraft & { cover?: { uri: string; key: string } | null; original?: TemplateRow; title: string; description: string; tags: string[]; destination: Destination; sourceId?: string; conflictSourceId?: string };
export type PreviewState = { mode: 'library'; id: string } | {
  mode: 'saved' | 'latest'; id: string; item?: TemplateRow; error?: string; retryable?: boolean;
};
export const destinations = [
  { key: 'PHONE', label: 'On this phone', detail: 'Only on this device.' }, { key: 'PRIVATE', label: 'Private online', detail: 'Only you, on any signed-in device.' },
  { key: 'LINK', label: 'Anyone signed in with the link', detail: 'Hidden from the public directory.' }, { key: 'LISTED', label: 'Public directory', detail: 'Anyone signed in can find this in Discover. Keep the wording respectful.' },
] as const;
export const tabs = [{ key: 'mine', label: 'My templates' }, { key: 'discover', label: 'Discover' }, { key: 'favourites', label: 'Favourites' }] as const;
export const emptyDraft: TemplateDraft = { title: '', description: '', tags: [], destination: 'PHONE', questions: [] };
export function libraryStatus(item: TemplateRow) {
  const storage = item.alsoOnline ? 'On this phone and private online' : item.phone ? 'On this phone' : item.listed ? 'Listed publicly' : item.isPublic ? 'Link access' : 'Private online';
  return item.borrowed ? 'Saved copy · ' + storage : storage;
}

export function templateClient(sessionId?: string) {
  return new TemplatesApi(createApiConfiguration({ sessionId }));
}

export function shareUrl(shareId: string) {
  return `${apiBaseUrl.replace(/\/$/, '')}/t/${shareId}`;
}
