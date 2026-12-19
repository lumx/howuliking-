import { useEffect, useMemo, useRef, useState } from 'react';
import { Share } from 'react-native';
import { TemplatesApi, type Listing, type PublicTemplate } from '@howuliking/api-client';
import { shareUrl } from '../library/model';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { matchesPublicSnapshot, savePhoneCopy, savePhoneSnapshot, syncReceipt, type PhoneTemplate } from '@/features/templates/phone-templates';
import { templateRow } from '@/use-directory';
import { copyOrRetryTemplate } from '@/features/templates/save-template';
import { writeInteraction } from '../template-edits';
import { publicTemplateUnavailable, type CardProps } from './constants';

export type ListingOptions = Pick<CardProps, 'sessionId' | 'owner' | 'onUse'> & {
  summary: Listing;
  initial?: PublicTemplate;
  signal: AbortSignal;
  onChange?: (row: Listing) => void;
  onUnavailable: () => void;
  onPortfolioChanged?: () => void;
};

export function useListingActions({ summary, initial, sessionId, owner, signal, onUse,
  onChange, onUnavailable, onPortfolioChanged }: ListingOptions) {
  const [detail, setDetail] = useState(initial);
  const [confirmedInteraction, setConfirmedInteraction] = useState<Partial<Pick<Listing, 'favourited' | 'myRating'>>>();
  const [pendingRatingCopy, setPendingRatingCopy] = useState<PhoneTemplate>();
  const [operation, setOperation] = useState<'open' | 'other'>();
  const [error, setError] = useState<{ message: string; retryRead?: boolean; retryOpen?: boolean }>();
  const [notice, setNotice] = useState('');
  const [refreshRequired, setRefreshRequired] = useState(false);
  const live = useRef(false);
  const busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const current = () => live.current && !signal.aborted && isApiSessionCurrent(sessionId);
  const row = { ...(detail?.listing ?? summary), ...confirmedInteraction };
  const { shareId } = row;
  const templates = useMemo(() => new TemplatesApi(createApiConfiguration({ sessionId })), [sessionId]);

  async function read(afterRating = false, opening = false) {
    try {
      const fresh = await templates.getPublicTemplate({ shareId }, { signal });
      if (!current()) return;
      if (!fresh.listing) throw new Error('Missing listing');
      setDetail(fresh);
      setConfirmedInteraction(undefined);
      setRefreshRequired(false);
      onChange?.(fresh.listing);
      if (!afterRating && (fresh.listing.ratingCount !== row.ratingCount || fresh.listing.starSum !== row.starSum
          || fresh.listing.listed !== row.listed)) onPortfolioChanged?.();
      return fresh;
    } catch (cause) {
      if (!current()) return;
      const failure = await describeApiError(cause, 'Couldn’t load this template.');
      if (!current()) return;
      if (publicTemplateUnavailable(failure.status)) {
        setDetail(undefined);
        onUnavailable();
      } else {
        if (failure.status === 401) {
          setDetail(undefined);
          setRefreshRequired(true);
        }
        setError({ message: failure.message, retryRead: true, retryOpen: opening && failure.status !== 401 });
      }
    }
  }
  async function recheckAccess(message: string) {
    setDetail(undefined);
    setRefreshRequired(true);
    const fresh = await read();
    if (fresh && current()) setError({ message: row.listed && !fresh.listing?.listed ? 'This template is now shared by link only.' : message });
  }
  async function act(action: () => Promise<void>, opening = false) {
    if (busy.current || !current()) return;
    busy.current = true;
    setOperation(opening ? 'open' : 'other'); setError(undefined); setNotice('');
    try { await action(); }
    catch (cause) {
      const failure = await describeApiError(cause, opening ? 'Couldn’t open this template. Try again.' : 'Couldn’t finish. Try again.');
      if (current()) {
        if (failure.status === 401) {
          setDetail(undefined);
          setRefreshRequired(true);
          setError({ message: failure.message, retryRead: true });
        } else if (failure.status === 403 || failure.status === 404) {
          await recheckAccess(failure.message);
        } else setError({ message: failure.message, retryOpen: opening });
      }
    } finally { busy.current = false; if (current()) setOperation(undefined); }
  }
  async function save(use: boolean) {
    const fresh = await read(false, use);
    if (!fresh || !current()) return;
    let id = fresh.listing?.owned ? fresh.listing.id : undefined;
    if (use && fresh.listing?.privateCopyId) {
      try {
        const copy = await templates.getTemplate({ id: fresh.listing.privateCopyId }, { signal });
        if (matchesPublicSnapshot(templateRow(copy), fresh)) id = copy.id;
      } catch (cause) { if (accessDenialStatus(cause) !== 404) throw cause; }
      if (!current()) return;
    }
    id ??= await savePhoneCopy(owner, sessionId, fresh);
    if (!current()) return;
    if (use) onUse(id);
    else {
      setNotice('Saved in My templates.');
      await read();
    }
  }
  async function saveForRating() {
    const fresh = await read();
    if (!fresh?.listing?.listed || fresh.listing.owned || !current()) return;
    if (!fresh.listing.saved) {
      const copy = pendingRatingCopy ?? savePhoneSnapshot(owner, fresh);
      setPendingRatingCopy(copy);
      await syncReceipt(owner, sessionId, copy, { signal });
      if (!current()) return;
      const saved = { ...fresh.listing, saved: true };
      setDetail({ ...fresh, listing: saved });
      onChange?.(saved);
    } else if (!pendingRatingCopy) return;
    setPendingRatingCopy(undefined);
    setNotice('Saved in My templates.');
  }
  function changeRating(value?: number) {
    void act(async () => {
      await writeInteraction(sessionId, shareId, { stars: value ?? null }, signal);
      if (!current()) return;
      confirmInteraction({ myRating: value });
      setNotice(value ? 'Rating submitted.' : 'Rating removed.');
      onPortfolioChanged?.();
      await read(true);
    });
  }
  function confirmInteraction(change: Partial<Pick<Listing, 'favourited' | 'myRating'>>) {
    setConfirmedInteraction(previous => ({ ...previous, ...change }));
    onChange?.({ ...row, ...change });
  }

  function toggleFavourite() {
    return act(async () => {
      const favourited = !row.favourited;
      await writeInteraction(sessionId, shareId, { favourite: favourited }, signal);
      if (!current()) return;
      confirmInteraction({ favourited });
      await read();
    });
  }

  function savePrivately() {
    return act(async () => {
      await copyOrRetryTemplate(templates, owner, shareId);
      if (!current()) return;
      setNotice('Saved privately online in My templates.');
      await read();
    });
  }

  function customize(open: (id: string) => void) {
    return act(async () => {
      const fresh = await read();
      if (!fresh || !current()) return;
      const id = await savePhoneCopy(owner, sessionId, fresh);
      if (current()) open(id);
    });
  }

  return {
    row, detail, working: Boolean(operation), opening: operation === 'open', error, notice, refreshRequired, pendingRatingCopy, changeRating,
    toggleFavourite, savePrivately, customize, saveForRating: () => act(saveForRating),
    save: (use: boolean) => act(() => save(use), use),
    refresh: () => act(async () => { await read(); }),
    share: () => act(async () => { await Share.share({ message: shareUrl(shareId) }); }),
    startReport() { setNotice(''); setError(undefined); },
    reportUnavailable() { return act(() => recheckAccess('Couldn’t report this template.')); },
    reportSent() { if (current()) setNotice('Report sent.'); },
  };
}
