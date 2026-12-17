import { TemplateEditsApi, type VisibilityChange } from '@howuliking/api-client';
import { createApiConfiguration, type Template } from '@/api';

type Interaction = { saved: true } | { favourite: boolean } | { stars: number | null };

export function writeInteraction(sessionId: string, shareId: string, change: Interaction, signal?: AbortSignal) {
  const config = createApiConfiguration({ sessionId });
  return new TemplateEditsApi(config).updateTemplateInteraction({ shareId, templateInteraction: change }, { signal });
}

export function changeVisibility(sessionId: string | undefined, item: Template, visibility: VisibilityChange['visibility']) {
  if (item.editRevision === undefined) throw new Error('Refresh your templates before changing sharing.');
  return new TemplateEditsApi(createApiConfiguration({ sessionId })).changeTemplateVisibility({
    id: item.id, visibilityChange: { visibility, expectedRevision: item.editRevision },
  });
}
