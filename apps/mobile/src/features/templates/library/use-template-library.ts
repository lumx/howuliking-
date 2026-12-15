import { usePhoneLibrary } from './use-phone-library';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { BackHandler, Platform, type TextInput } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useRouter, useLocalSearchParams, useFocusEffect, useNavigation, useCanGoBack, type NativeStackNavigationProp } from 'expo-router';
import { templateRow as mapTemplate, useDirectory } from '@/use-directory';
import { isFeaturedStarter } from '@/features/templates/template-art';
import { accessDenialStatus } from '@/api-errors';
import { phoneTemplate, sameSnapshot } from '@/features/templates/phone-templates';
import { readRoundDraft } from '@/features/rounds/round-draft';
import { type QuestionEditorFocus } from '@/features/rounds/question-editor';
import { type TemplateAttempt } from '@/features/templates/save-template';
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
  const page = useDirectory('templates', search, tab === 'mine');
  const [error, setError] = useState<string>();
  const owner = user?.id;
  const { local, setLocal, unreadable, phoneLoading, phoneRead, reloadPhone } = usePhoneLibrary({
    owner, sessionId, demoMode, enabled: tab === 'mine' && rowsReady, setError,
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
      } else void readRoundDraft(owner).then(async value => {
        if (!current() || !value) return;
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
          setDraft({ ...emptyDraft, original, questions: value.questions, title: original.title,
            description: original.description ?? '', tags: original.tagIds ?? [] });
        } else setDraft({ ...emptyDraft, questions: value.questions, title: value.title, sourceId: value.templateOriginId ?? value.sourceEditionId });
      }).catch(() => { if (current()) setError('Couldn’t open your draft.'); });
    } catch { setError('Couldn’t open the templates on this phone.'); }
    return () => request.abort();
  }, [owner, sessionId, demoMode, params.editPhone, params.fromDraft]));
  const items = useMemo<TemplateRow[]>(() => {
    if (!rowsReady) return [];
    if (demoMode) return demoTemplates.filter(t => [t.title, ...t.questions.map(q => q.prompt)].join(' ').toLowerCase().includes(search.toLowerCase()))
      .map(t => ({ ...t, builtIn: t.id.startsWith('t-') }));
    const online = page.items.map(mapTemplate);
    const borrowed = new Map(online.filter(t => t.borrowed && t.sourceId).map(t => [t.sourceId, t]));
    const merged = new Set<string>();
    const needle = search.trim().toLowerCase();
    const matches = needle ? local.filter(t => t.title.toLowerCase().includes(needle)
      || t.questions.some(q => q.prompt.toLowerCase().includes(needle))) : local;
    const phone = matches.map(t => {
      const copy = t.borrowed && t.sourceId ? borrowed.get(t.sourceId) : undefined;
      if (!copy || !sameSnapshot(t, copy)) return t;
      merged.add(copy.id);
      return { ...t, alsoOnline: true };
    });
    return [...phone, ...online.filter(t => !merged.has(t.id))];
  }, [rowsReady, demoMode, demoTemplates, search, page.items, local]);
  const loading = !rowsReady || page.loading || phoneLoading;
  const loadError = page.error;
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ message: string; tone: 'success' | 'info' }>();
  const attemptRef = useRef<TemplateAttempt | null>(null);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);

  const [showErrors, setShowErrors] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const descriptionInput = useRef<ComponentRef<typeof TextInput>>(null);
  const editorFocus = useRef<QuestionEditorFocus>(null);
  const editingTemplate = Boolean(draft);
  const [selecting, setSelecting] = useState(false);
  const [selectionAttempted, setSelectionAttempted] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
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
    setSelectionAttempted(false);
    setSelecting(false);
    setSelected([]);
    setError(undefined);
  }, []);

  useFocusEffect(useCallback(() => {
    if (!editingTemplate && !selecting) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!busy.current) {
        if (editingTemplate) {
          setDraft(null);
          setError(undefined);
        } else endSelection();
      }
      return true;
    });
    return () => back.remove();
  }, [editingTemplate, selecting, endSelection]));

  const sections = useMemo(() => {
    const personal = items.filter(item => !item.builtIn);
    const starters = selecting ? [] : items.filter(item => item.builtIn);
    return [
      { key: 'personal', data: personal },
      { key: 'starters', data: [...starters.filter(item => isFeaturedStarter(item.id)), ...starters.filter(item => !isFeaturedStarter(item.id))] },
    ].filter(({ data }) => data.length);
  }, [items, selecting]);

  function startNew() {
    editorStarted.current = true;
    setShowErrors(false);
    setShowDetails(false);
    setNotice(undefined);
    setError(undefined);
    attemptRef.current = null;
    setDraft({ ...emptyDraft, questions: [{ id: randomUUID(), prompt: '', position: 0 }] });
  }

  function startEdit(item: TemplateRow) {
    editorStarted.current = true;
    setShowErrors(false);
    setShowDetails(Boolean(item.description || item.tagIds?.length));
    setNotice(undefined);
    setError(undefined);
    attemptRef.current = null;
    setDraft({ original: item, title: item.title, description: item.description ?? '', tags: item.tagIds ?? [],
      destination: item.phone || item.borrowed ? 'PHONE' : item.listed ? 'LISTED' : item.isPublic ? 'LINK' : 'PRIVATE',
      questions: item.questions.map(question => ({ ...question })) });
  }

  return {
    router, setDemoTemplates, sessionId, demoMode, capture, search, setSearch, params, tab,
    setTab, rowsReady, page, setLocal, unreadable, phoneRead, owner, reloadPhone, loading,
    loadError, busy, saving, setSaving, error, setError, notice, setNotice, attemptRef, draft,
    setDraft, showErrors, setShowErrors, showDetails, setShowDetails, nameInput,
    descriptionInput, editorFocus, selecting, setSelecting, selectionAttempted,
    setSelectionAttempted, selected, setSelected, previewState, setPreviewState,
    previewRequest, setManagedId, libraryDialog, setLibraryDialog, preview, managed,
    deleteItem, deleteLabel, endSelection, sections, startNew, startEdit,
  };
}

export type TemplateLibrary = ReturnType<typeof useTemplateLibrary>;
