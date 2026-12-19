import { TemplatesApi } from '@howuliking/api-client';
import { useCallback, useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { createApiConfiguration, isApiSessionCurrent, type Question, type Template } from '@/api';
import { phoneTemplate } from '@/features/templates/phone-templates';
import { useProductAnalytics } from '@/product-analytics';
import { useDemoData, useSession } from '@/state';
import { templateRow } from '@/use-directory';
import type { RoundDraft } from '@/features/rounds/round-draft';

type TemplateResult = { id: string; selection?: string } & (
  | { status: 'resolved' | 'error' }
  | { status: 'confirm'; template: Template }
);

export function samePrompts(left: Question[], right: Question[]) {
  return left.length === right.length && left.every(({ prompt }, index) => prompt === right[index].prompt);
}

export function useTemplateSelection({ accountId, enabled, editableDraft, update }: {
  accountId: string;
  enabled: boolean;
  editableDraft: () => RoundDraft | undefined;
  update: (change: Partial<RoundDraft>) => void;
}) {
  const { templateId, selection } = useLocalSearchParams<{ templateId?: string; selection?: string }>();
  const { sessionId, demoMode } = useSession();
  const { templates: demoTemplates } = useDemoData();
  const { record } = useProductAnalytics();
  const [result, setResult] = useState<TemplateResult>();
  const active = result && result.id === templateId && result.selection === selection ? result : undefined;
  const dialog = active?.status === 'confirm' ? active.template : undefined;
  const loading = Boolean(templateId && !active);

  const chooseTemplate = useCallback((template: Template, confirmed = false) => {
    const current = editableDraft();
    if (!current) return;
    const sourceEditionId = template.borrowed ? template.sourceId : template.listed ? template.id : undefined;
    const source = { sourceEditionId, templateOriginId: sourceEditionId, selectedTemplateId: template.id };
    const pending = current.pendingPrompt?.trim();
    if (!confirmed && !pending && samePrompts(current.questions, template.questions)) {
      update(source);
    } else if (!confirmed && ((!current.untouchedStarter && current.questions.length) || pending)) {
      setResult({ id: template.id, selection, status: 'confirm', template });
      return;
    } else {
      record('TEMPLATE_APPLIED');
      update({ ...source, questions: template.questions, pendingPrompt: undefined });
    }
    setResult({ id: template.id, selection, status: 'resolved' });
  }, [editableDraft, record, selection, update]);

  useEffect(() => {
    if (!templateId || !enabled || !loading || !editableDraft() || (!demoMode && !sessionId)) return;
    const id = templateId;
    const request = new AbortController();
    const current = () => !request.signal.aborted && (demoMode || Boolean(sessionId && isApiSessionCurrent(sessionId)));
    async function resolveTemplate() {
      try {
        const template = id.startsWith('phone-') ? phoneTemplate(accountId, id)
          : demoMode ? demoTemplates.find(item => item.id === id)
          : templateRow(await new TemplatesApi(createApiConfiguration({ sessionId })).getTemplate({ id }, { signal: request.signal }));
        if (!current() || !editableDraft()) return;
        if (!template || template.id !== id) throw new Error('Template unavailable');
        chooseTemplate(template);
      } catch {
        if (current()) setResult({ id, selection, status: 'error' });
      }
    }
    void resolveTemplate();
    return () => request.abort();
  }, [accountId, chooseTemplate, demoMode, demoTemplates, editableDraft, enabled, loading, selection, sessionId, templateId]);

  return {
    templateId, dialog, templateUnresolved: loading || active?.status === 'error',
    templateFailed: active?.status === 'error',
    keepQuestions: () => { if (templateId) setResult({ id: templateId, selection, status: 'resolved' }); },
    retryTemplate: () => setResult(undefined),
    replaceQuestions: () => { if (dialog) chooseTemplate(dialog, true); },
  };
}
