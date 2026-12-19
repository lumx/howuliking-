import { useCallback, useState } from 'react';
import { useFocusedReload } from '@/use-focused-reload';
import { Button, Notice } from '@/design-system/ui';
import { recoverDrafts } from './template-recovery';
import type { TemplateRecovery } from './template-recovery';

export function UnfinishedTemplates({ owner, resume }: {
  owner: string; resume: (entry: TemplateRecovery & { id: string }) => void;
}) {
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof recoverDrafts>>>();
  const retry = useFocusedReload(useCallback(() => {
    let active = true;
    void recoverDrafts(owner).then(value => {
      if (active) setEntries(value);
    }, () => {
      if (active) setEntries({ result: [], failed: true });
    });
    return () => { active = false; setEntries(undefined); };
  }, [owner]));
  return <>
    {entries?.failed && <Notice message="Some unfinished templates couldn’t be opened."
      action={{ label: 'Retry', onPress: retry }} />}
    {entries?.result.map(entry => <Button key={entry.id} variant="secondary" icon="pencil-outline"
      label={'Resume draft · ' + (entry.draft.title.trim() || entry.draft.questions[0]?.prompt.trim() || 'Untitled template')}
      onPress={() => resume(entry)} />)}
  </>;
}
