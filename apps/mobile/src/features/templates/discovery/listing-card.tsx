import { recordedRounds } from '../recorded-rounds';
import { TemplateQuestions } from '../template-questions';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useListingActions, type ListingOptions } from './use-listing-actions';
import { averageFormat } from '@/score-format';
import {
  ActionFooter, Button, ButtonRow, FormSection, GalleryIcon, Notice, ScreenHeader, ScreenModal, ScrollScreen, StarPicker,
} from '@/design-system/ui';
import { SafetyReportDialog } from '@/features/moderation/safety-report-dialog';
import { TemplateHighlight, TemplatePreviewChevron, templatePosterInk, type TemplatePosition } from '@/features/templates/listing-podium';
import { TemplateCover, TemplateThumbnail } from '@/features/templates/template-art';
import { TemplateTags, templateTagLabel } from '@/features/templates/template-tags';
import { TemplateFavouriteButton } from '@/features/templates/template-favourite';
import { useColors } from '@/design-system/tokens';
import { useStyles } from './styles';
import { ratingSummary, roundedRating, type CardProps } from './constants';

type Props = CardProps & ListingOptions & {
  position?: TemplatePosition;
  podiumList?: boolean;
  showUses?: boolean;
  discovery?: boolean;
  favourites?: boolean;
};

export function ListingCard(props: Props) {
  const { initial, position, podiumList = false, showUses = false,
    discovery = false, favourites = false, picker, onAuthor } = props;
  const [allQuestions, setAllQuestions] = useState(false);
  const actions = useListingActions({ ...props, onUse: id => {
    setAllQuestions(false);
    props.onUse(id);
  } });
  const { row, detail, working, error, notice, refreshRequired, pendingRatingCopy, changeRating } = actions;
  const { shareId } = row;
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const [expanded, setExpanded] = useState(Boolean(initial));
  const [copyOptions, setCopyOptions] = useState(false);
  const [reporting, setReporting] = useState(false);
  const loadError = <Notice message={error?.message ?? ''} action={error?.retryOpen && !working
    ? { label: 'Retry opening', onPress: () => void actions.save(true) } : error?.retryRead && !working
    ? { label: 'Retry', onPress: () => void actions.refresh() } : undefined} />;
  if (refreshRequired) return <View style={[styles.card, !initial && styles.listCard]}>
    {working && <ActivityIndicator accessibilityLabel="Checking template access" />}
    {loadError}
  </View>;
  const author = row.author && `@${row.author}`;
  const description = row.description?.trim() === row.name.trim() ? undefined : row.description;
  const count = `${row.questionCount} ${row.questionCount === 1 ? 'question' : 'questions'}`;
  const rating = row.listed ? ratingSummary('Template', row.starSum, row.ratingCount) : undefined;
  const canRate = row.listed && !row.owned;
  const previewAction = expanded ? undefined : 'View questions';
  const saveToRate = canRate && !row.saved;
  const uses = recordedRounds(row.useCount);
  const authorAndCount = [author, count].filter(Boolean).join(' · ');
  const listDetail = [authorAndCount, showUses && uses, rating].filter(Boolean).join(' · ');
  const label = podiumList
    ? [position && showUses && row.useCount > 0 && `Rank ${position}`, row.name, uses, authorAndCount, rating, previewAction].filter(Boolean).join(', ')
    : [row.name, description, listDetail, ...row.tagIds.map(templateTagLabel), previewAction].filter(Boolean).join(', ');
  const togglePreview = () => {
    setCopyOptions(false);
    setAllQuestions(false);
    setExpanded(!expanded);
    if (!expanded) void actions.refresh();
  };
  const shortenPreview = detail && detail.questions.length > 3;
  const rankUses = podiumList ? row.useCount : undefined;
  const posterInk = templatePosterInk(position);
  const posterText = posterInk && { color: posterInk };
  const previewShortcut = previewAction && <Text style={[styles.ratingAction, posterText]}>{previewAction}</Text>;
  const detailText = [styles.meta, posterText];
  const cardDetail = <View style={styles.detailRow}>
    {author ? <Text style={[...detailText, styles.shrink]}>{author}</Text> : null}
    <Text style={[...detailText, styles.shrink]}>{count}</Text>
    {row.listed && (row.ratingCount ? <View style={styles.rating}>
      <GalleryIcon name="star" size={14} color={posterInk ?? colors.muted} />
      <Text style={detailText}>{averageFormat.format(roundedRating(row.starSum, row.ratingCount))}</Text>
      <Text style={detailText}>({row.ratingCount.toLocaleString()})</Text>
    </View> : <Text style={detailText}>Unrated</Text>)}
  </View>;
  const usesLine = <Text style={detailText}>{uses}</Text>;
  const authorAction = expanded && author && onAuthor && (initial || !row.owned)
    ? <Button label={initial ? author : 'More by this creator'} variant="ghost" onPress={() => onAuthor(row.author)} /> : null;
  const favouriteCount = `${row.favouriteCount} ${row.favouriteCount === 1 ? 'favourite' : 'favourites'}`;
  const stats = !initial && (podiumList || showUses) ? favouriteCount : `${uses} · ${favouriteCount}`;
  const showReport = !row.owned && (expanded || (!favourites && !podiumList));
  const useButton = <Button label={actions.opening ? 'Opening…' : 'Use in a round'} busy={actions.opening} disabled={working} onPress={() => void actions.save(true)} />;
  const favourite = row.listed ? <TemplateFavouriteButton name={row.name} favourited={row.favourited}
    color={posterInk} disabled={working} onPress={actions.toggleFavourite} /> : null;
  return <View style={[styles.card, !initial && !position && styles.listCard, !initial && expanded && styles.openCard]}>
    {!initial && (position ? <TemplateHighlight position={position} showMedal={showUses} template={row} title={row.name} useCount={rankUses}
      detail={cardDetail} expanded={expanded} discovery={discovery}
      preview={{ label, onPress: togglePreview, disabled: working, trailingAction: favourite }}>
      {!podiumList && showUses && usesLine}
      {previewShortcut}
    </TemplateHighlight> : <View style={styles.summaryRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={label}
        accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: working }}
        disabled={working} style={({ pressed }) => [styles.summary, pressed && styles.pressed]} onPress={togglePreview}>
        <View style={styles.fill}>
          <Text style={styles.heading}>{row.name}</Text>
          {cardDetail}
          {(podiumList || showUses) && usesLine}
          {previewShortcut}
        </View>
        <TemplateThumbnail template={row} />
        {!discovery && <GalleryIcon name={expanded ? 'chevron-up' : 'chevron-forward'} size={16} color={colors.muted} />}
      </Pressable>
      {favourite}
      {discovery && <TemplatePreviewChevron expanded={expanded} color={colors.muted} disabled={working} onPress={togglePreview} />}
    </View>)}
    {expanded && detail && <View style={[styles.metadata, !initial && styles.previewInset]}>
      {initial && <TemplateCover template={row} title={row.name} count={detail.questions.length} />}
      {initial && (authorAction || favourite) && <View style={styles.summaryRow}>
        <View style={styles.creator}>{authorAction}</View>
        {favourite}
      </View>}
      {description ? <Text style={styles.body}>{description}</Text> : null}
      {rating && (initial || (podiumList && !discovery)) && <Text style={styles.meta}>{rating}</Text>}
      {row.listed && <Text style={styles.meta}>{stats}</Text>}
      <TemplateTags ids={row.tagIds} />
    </View>}
    {expanded && detail && <View style={[styles.expandedContent, !initial && styles.previewInset]}>
      <TemplateQuestions prompts={shortenPreview ? detail.questions.slice(0, 3) : detail.questions} />
      {shortenPreview && <Button variant="ghost" label={`Show all ${detail.questions.length} questions`}
        onPress={() => setAllQuestions(true)} />}
      <View style={styles.expandedActions}>
        <ButtonRow>
          {useButton}
          {!row.owned && <Button label={copyOptions ? 'Hide options' : 'Save or customize'} variant="secondary"
            disabled={working} onPress={() => setCopyOptions(!copyOptions)} />}
        </ButtonRow>
        {copyOptions && !row.owned && !pendingRatingCopy && <Button label="Save to phone" variant="secondary"
          disabled={working} onPress={() => void actions.save(false)} />}
        {copyOptions && !row.owned && !row.privateCopyId && <Button label="Save privately online" variant="secondary" disabled={working} onPress={actions.savePrivately} />}
        {copyOptions && !row.owned && <Button label="Customize a copy" variant="secondary" disabled={working}
          onPress={() => void actions.customize(id => router.push({ pathname: '/templates', params: { editPhone: id, picker } }))} />}
        <Button label="Share link" disabled={working} variant="ghost" onPress={() => void actions.share()} />
      </View>
      {canRate && <FormSection title="Your rating">
        {saveToRate ? (pendingRatingCopy ? (
          <Notice tone="info" message="Saved on this phone. Finish syncing to rate this template."
            action={{ label: 'Retry sync', disabled: working, onPress: () => void actions.saveForRating() }} />
        ) : <>
          <Text style={styles.body}>Save this template to leave a rating.</Text>
          {!copyOptions && <Button label="Save to phone to rate" variant="secondary" disabled={working} onPress={() => void actions.saveForRating()} />}
        </>) : <>
          <StarPicker label={row.name} value={row.myRating} disabled={working} onChange={changeRating} />
          {row.myRating && <Button label="Remove rating" variant="ghost" disabled={working} onPress={() => changeRating()} />}
        </>}
      </FormSection>}
      {detail.sourceShareId && <Button label={'Based on ' + detail.sourceTitle} variant="ghost"
        onPress={() => router.push({ pathname: '/t/[id]', params: { id: detail.sourceShareId!, picker } })} />}
    </View>}
    {((!initial && authorAction) || showReport) && <View style={styles.actions}>
      {!initial && authorAction}
      {showReport && <Button label="Report" accessibilityLabel={`Report template ${row.name}`} variant="ghost"
        disabled={working} onPress={() => { actions.startReport(); setReporting(true); }} />}
    </View>}
    {working && !actions.opening && <ActivityIndicator accessibilityLabel="Loading" />}
    {!allQuestions && loadError}
    {allQuestions && detail && <ScreenModal onRequestClose={() => setAllQuestions(false)}>
      <ScrollScreen style={styles.questionScreen} accent="templates" accessibilityViewIsModal footer={<ActionFooter pinned>
        {loadError}
        {useButton}
      </ActionFooter>}>
        <ScreenHeader title={row.name} banner="templates" back={{ label: 'Back to preview', onPress: () => setAllQuestions(false) }} />
        <TemplateQuestions prompts={detail.questions} />
      </ScrollScreen>
    </ScreenModal>}
    <Notice tone="success" message={notice} />
    {reporting && <SafetyReportDialog type="TEMPLATE" target={shareId} onClose={() => setReporting(false)}
      onUnavailable={() => {
        setReporting(false);
        void actions.reportUnavailable();
      }}
      onSent={() => { setReporting(false); actions.reportSent(); }} />}
  </View>;
}
