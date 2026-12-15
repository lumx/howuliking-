import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Share, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { DiscoveryApi, TemplatesApi, type Listing, type PublicTemplate } from '@howuliking/api-client';
import { averageFormat } from '@/score-format';
import { apiBaseUrl, createApiConfiguration, isApiSessionCurrent } from '@/api';
import { accessDenialStatus, describeApiError } from '@/api-errors';
import { matchesPublicSnapshot, savePhoneCopy, savePhoneSnapshot, syncReceipt, type PhoneTemplate } from '@/features/templates/phone-templates';
import { templateRow } from '@/use-directory';
import { copyOrRetryTemplate } from '@/features/templates/save-template';
import {
  Button, ButtonRow, FormSection, GalleryIcon, IconButton, Notice, StarPicker,
} from '@/design-system/ui';
import { SafetyReportDialog } from '@/features/moderation/safety-report-dialog';
import { TemplateHighlight, TemplatePreviewChevron, templatePosterInk, type TemplatePosition } from '@/features/templates/listing-podium';
import { TemplateCover, TemplateThumbnail } from '@/features/templates/template-art';
import { TemplateTags, templateTagLabel } from '@/features/templates/template-tags';
import { TemplateFavouriteButton, writeTemplateFavourite } from '@/features/templates/template-favourite';
import { useColors } from '@/design-system/tokens';
import { useStyles } from './styles';
import { publicTemplateUnavailable, ratingSummary, roundedRating, type CardProps } from './constants';

export function ListingCard({ summary, initial, position, podiumList = false, showUses = false, compact = false, discovery = false, keepActionsVisible = false, sessionId, owner, picker, signal, onUse, onAuthor, onChange, onUnavailable, onPortfolioChanged }: CardProps & {
  summary: Listing; initial?: PublicTemplate; position?: TemplatePosition; podiumList?: boolean; showUses?: boolean; compact?: boolean; discovery?: boolean; keepActionsVisible?: boolean; signal: AbortSignal; onChange?: (row: Listing) => void; onUnavailable: () => void; onPortfolioChanged?: () => void;
}) {
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const [expanded, setExpanded] = useState(Boolean(initial));
  const [detail, setDetail] = useState(initial);
  const [confirmedInteraction, setConfirmedInteraction] = useState<Partial<Pick<Listing, 'favourited' | 'myRating'>>>();
  const [pendingRatingCopy, setPendingRatingCopy] = useState<PhoneTemplate>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<{ message: string; retryRead?: boolean }>();
  const [notice, setNotice] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const live = useRef(false);
  const busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const current = () => live.current && !signal.aborted && isApiSessionCurrent(sessionId);
  const row = { ...(detail?.listing ?? summary), ...confirmedInteraction };
  const { shareId } = row;
  const config = createApiConfiguration({ sessionId });
  const directory = new DiscoveryApi(config);
  async function read(afterRating = false) {
    try {
      const fresh = await new TemplatesApi(config).getPublicTemplate({ shareId }, { signal });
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
        setError({ message: failure.message, retryRead: true });
      }
    }
  }
  async function recheckAccess(message: string) {
    setDetail(undefined);
    setRefreshRequired(true);
    const fresh = await read();
    if (fresh && current()) setError({ message: row.listed && !fresh.listing?.listed ? 'This template is now shared by link only.' : message });
  }
  async function act(action: () => Promise<void>) {
    if (busy.current || !current()) return;
    busy.current = true;
    setWorking(true); setError(undefined); setNotice('');
    try { await action(); }
    catch (cause) {
      const failure = await describeApiError(cause, 'Couldn’t finish. Try again.');
      if (current()) {
        if (failure.status === 401) {
          setDetail(undefined);
          setRefreshRequired(true);
          setError({ message: failure.message, retryRead: true });
        } else if (failure.status === 403 || failure.status === 404) {
          await recheckAccess(failure.message);
        } else setError({ message: failure.message });
      }
    } finally { busy.current = false; if (current()) setWorking(false); }
  }
  async function save(use: boolean) {
    const fresh = await read();
    if (!fresh || !current()) return;
    let id = fresh.listing?.owned ? fresh.listing.id : undefined;
    if (use && fresh.listing?.privateCopyId) {
      try {
        const copy = await new TemplatesApi(config).getTemplate({ id: fresh.listing.privateCopyId }, { signal });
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
      if (value) await directory.rateTemplate({ shareId, templateStars: { stars: value } });
      else await directory.removeTemplateRating({ shareId });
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
  const loadError = <Notice message={error?.message ?? ''} action={error?.retryRead && !working
    ? { label: 'Retry', onPress: () => void act(async () => { await read(); }) } : undefined} />;
  if (refreshRequired) return <View style={[styles.card, !initial && styles.listCard]}>
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    {loadError}
  </View>;
  const author = row.author && `@${row.author}`;
  const count = `${row.questionCount} ${row.questionCount === 1 ? 'question' : 'questions'}`;
  const rating = row.listed ? ratingSummary('Template', row.starSum, row.ratingCount) : undefined;
  const canRate = row.listed && !row.owned;
  const previewAction = expanded ? undefined : keepActionsVisible ? 'View questions'
    : canRate ? (row.myRating ? 'Edit your rating' : 'Rate template') : undefined;
  const saveToRate = canRate && !row.saved;
  const uses = `${row.useCount.toLocaleString()} measured ${row.useCount === 1 ? 'use' : 'uses'}`;
  const authorAndCount = [author, count].filter(Boolean).join(' · ');
  const listDetail = [authorAndCount, showUses && uses, rating].filter(Boolean).join(' · ');
  const label = podiumList
    ? [position && `Rank ${position}`, row.name, uses, authorAndCount, rating, previewAction].filter(Boolean).join(', ')
    : [row.name, row.description, listDetail, ...row.tagIds.map(templateTagLabel), previewAction].filter(Boolean).join(', ');
  const togglePreview = () => {
    setOptionsOpen(false);
    setExpanded(!expanded);
    if (!expanded) void act(async () => { await read(); });
  };
  const rankUses = podiumList ? row.useCount : undefined;
  const posterInk = templatePosterInk(position, rankUses);
  const posterText = posterInk && { color: posterInk };
  const previewShortcut = previewAction && <Text style={[styles.ratingAction, posterText]}>{previewAction}</Text>;
  const detailText = [styles.meta, posterText];
  const cardDetail = <View style={styles.detailRow}>
    {author ? <Text numberOfLines={1} style={[...detailText, styles.shrink]}>{author}</Text> : null}
    <Text style={[...detailText, styles.shrink]}>{`${author ? '· ' : ''}${count}${row.listed ? ' ·' : ''}`}</Text>
    {row.listed && <View style={styles.detailRow}>
      <GalleryIcon name="star" size={14} color={posterInk ?? colors.muted} />
      <Text style={detailText}>{row.ratingCount ? averageFormat.format(roundedRating(row.starSum, row.ratingCount)) : '0'}</Text>
    </View>}
  </View>;
  const usesLine = <Text style={detailText}>{uses}</Text>;
  const authorAction = expanded && author ? <Button label={author} variant="ghost" onPress={() => onAuthor(row.author)} /> : null;
  const showOptions = keepActionsVisible && !row.owned;
  const showReport = !row.owned && (keepActionsVisible ? optionsOpen : !podiumList || expanded);
  const favourite = row.listed ? <TemplateFavouriteButton name={row.name} favourited={row.favourited}
    color={posterInk} disabled={working} onPress={() => void act(async () => {
    const favourited = !row.favourited;
    await writeTemplateFavourite(directory, shareId, favourited, signal);
    if (!current()) return;
    confirmInteraction({ favourited });
    await read();
    })} /> : null;
  return <View style={[styles.card, !initial && (!position || discovery) && styles.listCard]}>
    {!initial && (position ? <TemplateHighlight position={position} template={row} title={row.name} useCount={rankUses}
      detail={cardDetail} expanded={expanded} discovery={discovery}
      preview={{ label, onPress: togglePreview, disabled: working, trailingAction: favourite }}>
      {!podiumList && showUses && usesLine}
      {!discovery && !podiumList && <TemplateTags ids={row.tagIds} />}
      {previewShortcut}
    </TemplateHighlight> : <View style={styles.summaryRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={label}
        accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: working }}
        disabled={working} style={({ pressed }) => [styles.summary, pressed && styles.pressed]} onPress={togglePreview}>
        <View style={styles.fill}>
          <Text style={styles.heading}>{row.name}</Text>
          {!compact && !discovery && row.description ? <Text style={styles.body}>{row.description}</Text> : null}
          {cardDetail}
          {(podiumList || showUses) && usesLine}
          {!compact && !discovery && <TemplateTags ids={row.tagIds} />}
          {previewShortcut}
        </View>
        <TemplateThumbnail template={row} />
        {!discovery && <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'} size={16} color={colors.muted} />}
      </Pressable>
      {favourite}
      {discovery && <TemplatePreviewChevron expanded={expanded} color={colors.muted} disabled={working} onPress={togglePreview} />}
    </View>)}
    {(initial || ((podiumList || compact || position) && expanded)) && <View style={styles.metadata}>
      {initial && detail && <TemplateCover template={row} title={row.name} count={detail.questions.length} />}
      {row.description ? <Text style={styles.body}>{row.description}</Text> : null}
      {rating && (initial || (podiumList && !discovery)) && <Text style={styles.meta}>{rating}</Text>}
      {(!position || podiumList) && <TemplateTags ids={row.tagIds} />}
    </View>}
    {expanded && detail && <View style={styles.expandedContent}>
      <FormSection title="Questions in this set"><View>
        {detail.questions.map((prompt, i) => <View key={i} style={[styles.prompt, i < detail.questions.length - 1 && styles.promptDivider]}
          accessible accessibilityLabel={`Question ${i + 1}, ${prompt}`}>
          <Text style={[styles.body, styles.fill]}>{prompt}</Text><Text style={styles.heading}>{i + 1}</Text>
        </View>)}
      </View></FormSection>
      <View style={styles.expandedActions}>
        <ButtonRow>
          <Button label="Use template" disabled={working} onPress={() => void act(() => save(true))} />
          {!row.owned && !saveToRate && <Button label="Save to phone" variant="secondary" disabled={working} onPress={() => void act(() => save(false))} />}
        </ButtonRow>
        {!row.owned && !row.privateCopyId && <Button label="Save privately online" variant="secondary" disabled={working} onPress={() => void act(async () => {
          await copyOrRetryTemplate(new TemplatesApi(config), owner, shareId);
          if (!current()) return;
          setNotice('Saved privately online in My templates.');
          await read();
        })} />}
        {!row.owned && <Button label="Customize a copy" variant="secondary" disabled={working} onPress={() => void act(async () => {
          const fresh = await read();
          if (!fresh || !current()) return;
          const id = await savePhoneCopy(owner, sessionId, fresh);
          if (current()) router.push({ pathname: '/templates', params: { editPhone: id, picker } });
        })} />}
        <Button label="Share link" variant="ghost" onPress={() => void act(async () => { await Share.share({ message: apiBaseUrl.replace(/\/$/, '') + '/t/' + shareId }); })} />
      </View>
      {canRate && <FormSection title="Your rating">
        {saveToRate ? (pendingRatingCopy ? (
          <Notice tone="info" message="Saved on this phone. Finish syncing to rate this template."
            action={{ label: 'Retry sync', disabled: working, onPress: () => void act(saveForRating) }} />
        ) : <>
          <Text style={styles.body}>Save this template to leave a rating.</Text>
          <Button label="Save to phone to rate" variant="secondary" disabled={working} onPress={() => void act(saveForRating)} />
        </>) : <>
          <StarPicker label={row.name} value={row.myRating} disabled={working} onChange={changeRating} />
          {row.myRating && <Button label="Remove rating" variant="ghost" disabled={working} onPress={() => changeRating()} />}
        </>}
      </FormSection>}
      {row.listed && <Text style={styles.meta}>{[uses, `${row.favouriteCount} ${row.favouriteCount === 1 ? 'favourite' : 'favourites'}`].filter(Boolean).join(' · ')}</Text>}
      {detail.sourceShareId && <Button label={'Based on ' + detail.sourceTitle} variant="ghost"
        onPress={() => router.push({ pathname: '/t/[id]', params: { id: detail.sourceShareId! } })} />}
    </View>}
    {(Boolean(authorAction) || Boolean(initial && favourite) || showOptions || showReport) && <View style={styles.actions}>
      {authorAction}
      {initial && favourite}
      {showOptions && <IconButton label={`Options for ${row.name}`} icon="ellipsis-horizontal"
        disabled={working} expanded={optionsOpen} onPress={() => setOptionsOpen(!optionsOpen)} />}
      {showReport && <Button label="Report" accessibilityLabel={`Report template ${row.name}`} variant="ghost"
        disabled={working} onPress={() => { setNotice(''); setError(undefined); setReporting(true); }} />}
    </View>}
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    {loadError}
    <Notice tone="success" message={notice} />
    {reporting && <SafetyReportDialog type="TEMPLATE" target={shareId} onClose={() => setReporting(false)}
      onUnavailable={() => {
        if (!current()) return;
        setReporting(false);
        void act(() => recheckAccess('Couldn’t report this template.'));
      }}
      onSent={() => { if (current()) { setReporting(false); setNotice('Report sent.'); } }} />}
  </View>;
}
