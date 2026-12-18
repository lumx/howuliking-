import type { TemplateRecovery } from './template-recovery';
import { useTemplateRecovery } from './use-template-recovery';
import { usePhoneLibrary } from './use-phone-library';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, Platform, type TextInput } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useRouter, useLocalSearchParams, useFocusEffect, useNavigation, useCanGoBack, type NativeStackNavigationProp } from 'expo-router';
import { templateRow as mapTemplate, useDirectory } from '@/use-directory';
import { accessDenialStatus } from '@/api-errors';
import { phoneTemplate, sameSnapshot } from '@/features/templates/phone-templates';
import { readRoundDraft } from '@/features/rounds/round-draft';
import { type QuestionEditorFocus } from '@/features/rounds/question-editor';
import { isApiSessionCurrent } from '@/api';
import { useData, useSession } from '@/state';
import { useFocusedActionScope } from '@/use-focused-action-scope';
import { type TemplateRow, type TemplateDraft, type PreviewState, emptyDraft, templateClient } from './model';

export function useTemplateLibrary() {
  const router = useRouter();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const { templates: demoTemplates, setDemoTemplates } = useData();
  const { sessionId, user, demoMode } = useSession();
  const { capture } = useFocusedActionScope();
  const [search, setSearch] = useState('');
  const params = useLocalSearchParams<{ picker?: string; author?: string; editPhone?: string; fromDraft?: string }>();
  const [tab, setTab] = useState<'mine' | 'discover' | 'favourites'>(params.author ? 'discover' : 'mine');
  const canGoBack = useCanGoBack();
  const [rowsReady, setRowsReady] = useState(Platform.OS === 'web' || !canGoBack);
  useLayoutEffect(() => {
    if (rowsReady) return;
    const unsubscribe = navigation.addListener('transitionEnd', ({ data }) => {
      if (!data.closing) setRowsReady(true);
    });
    // Restored and unanimated routes can appear without sending a transition event.
    const fallback = setTimeout(() => setRowsReady(true), 500);
    return () => { unsubscribe(); clearTimeout(fallback); };
  }, [navigation, rowsReady]);
  const page = useDirectory('templates', search, tab === 'mine', undefined, { restorePageDepth: true });
  const [error, setError] = useState<string>();
  const owner = user?.id;
  const { local, setLocal, unreadable, phoneLoading, phoneError, phoneRead, reloadPhone } = usePhoneLibrary({
    owner, sessionId, demoMode, enabled: tab === 'mine' && rowsReady,
  });
  // An explicit editor choice takes precedence over a delayed route draft.
  const editorStarted = useRef(false);
  useFocusEffect(useCallback(() => {
    if (!owner || demoMode || !sessionId || editorStarted.current || (!params.editPhone && !params.fromDraft)) return;
    const request = new AbortController();
    const current = () => !editorStarted.current && !request.signal.aborted && isApiSessionCurrent(sessionId);
    try {
      if (params.editPhone) {
        const source = phoneTemplate(owner, params.editPhone);
        if (source) startEdit(source);
        else setError('This copy is no longer on this phone.');
      } else void readRoundDraft(owner).then(async value => {
        if (!current()) return;
        if (!value) { setError('This round draft is no longer available.'); return; }
        const selected = value.selectedTemplateId;
        let original: TemplateRow | undefined;
        if (selected?.startsWith('phone-')) original = phoneTemplate(owner, selected);
        else if (selected) {
          try { original = mapTemplate(await templateClient(sessionId).getTemplate({ id: selected }, { signal: request.signal })); }
          catch (cause) { if (accessDenialStatus(cause) !== 404) throw cause; }
        }
        if (!current()) return;
        editorStarted.current = true;
        if (original?.borrowed) {
          setShowDetails(Boolean(original.description || original.tagIds?.length));
          setDraft({ ...emptyDraft, original, questions: value.questions, title: original.title,
            description: original.description ?? '', tags: original.tagIds ?? [] });
        } else setDraft({ ...emptyDraft, questions: value.questions, title: value.title, sourceId: value.templateOriginId ?? value.sourceEditionId });
      }).catch(() => { if (current()) setError('Couldn’t open your draft.'); });
    } catch { setError('Couldn’t open the templates on this phone.'); }
    return () => request.abort();
  }, [owner, sessionId, demoMode, params.editPhone, params.fromDraft]));
  const items = useMemo<TemplateRow[]>(() => {
    if (!rowsReady) return [];
    const needle = search.trim().toLowerCase();
    const matchesSearch = (t: Pick<TemplateRow, 'title' | 'questions'>) => t.title.toLowerCase().includes(needle)
      || t.questions.some(q => q.prompt.toLowerCase().includes(needle));
    if (demoMode) return demoTemplates.filter(matchesSearch).map(t => ({ ...t, builtIn: false, phone: true }));
    const online = page.items.filter(item => !item.builtIn).map(mapTemplate);
    const borrowed = new Map(online.filter(t => t.borrowed && t.sourceId).map(t => [t.sourceId, t]));
    const merged = new Set<string>();
    const matches = needle ? local.filter(matchesSearch) : local;
    const phone = matches.map(t => {
      const copy = t.borrowed && t.sourceId ? borrowed.get(t.sourceId) : undefined;
      if (!copy || !sameSnapshot(t, copy)) return t;
      merged.add(copy.id);
      return { ...t, alsoOnline: true };
    });
    return [...phone, ...online.filter(t => !merged.has(t.id))];
  }, [rowsReady, demoMode, demoTemplates, search, page.items, local]);
  const loading = !rowsReady || page.loading || phoneLoading;
  const loadError = page.error || phoneError || unreadable.length > 0;
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: 'success' | 'info' }>();
  const recovery = useTemplateRecovery(owner, setError);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const [showErrors, setShowErrors] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const descriptionInput = useRef<ComponentRef<typeof TextInput>>(null);
  const editorFocus = useRef<QuestionEditorFocus>(null);

  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelected] = useState<string[]>([]);
  const selected = items.filter(item => selectedIds.includes(item.id));
  const [previewState, setPreviewState] = useState<PreviewState>();
  const previewRequest = useRef<AbortController | undefined>(undefined);
  const [managedId, setManagedId] = useState<string>();
  const [libraryDialog, setLibraryDialog] = useState<
    { kind: 'copies' } | { kind: 'selection'; current: () => boolean } | { kind: 'item'; id: string; current: () => boolean }
  >();
  const preview = previewState?.mode === 'library' ? items.find(({ id }) => id === previewState.id) : previewState?.item;
  const managed = items.find(({ id }) => id === managedId);
  const deleteItem = libraryDialog?.kind === 'item' && libraryDialog.id === managed?.id ? libraryDialog : undefined;
  const deleteLabel = managed?.alsoOnline ? 'Remove phone copy' : 'Delete template';
  if (previewState?.mode === 'library' && !preview && !loading) setPreviewState(undefined);
  useFocusEffect(useCallback(() => () => {
    previewRequest.current?.abort();
    setPreviewState(undefined);
    setManagedId(undefined);
    setLibraryDialog(undefined);
  }, []));

  const endSelection = useCallback(() => {
    setSelecting(false);
    setSelected([]);
    setError(undefined);
  }, []);

  useFocusEffect(useCallback(() => {
    if (!selecting) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy.current) endSelection();
      return true;
    });
    return () => back.remove();
  }, [selecting, endSelection]));

  function resume(entry: TemplateRecovery & { id: string }) {
    editorStarted.current = true;
    recovery.restore(entry);
    setShowDetails(Boolean(entry.draft.description || entry.draft.tags.length));
    setShowErrors(false);
    setError(entry.draft.conflictSourceId ? 'Review the latest version before saving.' : undefined);
    setDraft(entry.draft);
  }

  function startNew() {
    editorStarted.current = true;
    setShowErrors(false);
    setShowDetails(false);
    setNotice(undefined);
    setError(undefined);
    setDraft({ ...emptyDraft, questions: [{ id: randomUUID(), prompt: '', position: 0 }] });
  }

  function startEdit(item: TemplateRow) {
    editorStarted.current = true;
    setShowErrors(false);
    setShowDetails(Boolean(item.description || item.tagIds?.length));
    setNotice(undefined);
    setError(undefined);
    setDraft({ original: item, title: item.title, description: item.description ?? '', tags: item.tagIds ?? [],
      destination: item.phone || item.borrowed ? 'PHONE' : item.listed ? 'LISTED' : item.isPublic ? 'LINK' : 'PRIVATE',
      questions: item.questions.map(question => ({ ...question })) });
  }

  return {
    ...recovery, resume, router, setDemoTemplates, sessionId, demoMode, capture, search, setSearch, params, tab,
    setTab, rowsReady, page, setLocal, unreadable, phoneRead, phoneError, owner, reloadPhone, loading,
    loadError, busy, saving, setSaving, error, setError, notice, setNotice, draft,
    setDraft, showErrors, setShowErrors, showDetails, setShowDetails, nameInput,
    descriptionInput, editorFocus, selecting, setSelecting, selectedIds,
    selected, setSelected, previewState, setPreviewState,
    previewRequest, setManagedId, libraryDialog, setLibraryDialog, preview, managed,
    deleteItem, deleteLabel, endSelection, items, startNew, startEdit,
  };
}

export type TemplateLibrary = ReturnType<typeof useTemplateLibrary>;
