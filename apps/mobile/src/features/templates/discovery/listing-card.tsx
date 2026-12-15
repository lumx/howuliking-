import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useListingActions, type ListingOptions } from './use-listing-actions';
import { averageFormat } from '@/score-format';
import {
  Button, ButtonRow, FormSection, GalleryIcon, IconButton, Notice, StarPicker,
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
  compact?: boolean;
  discovery?: boolean;
  keepActionsVisible?: boolean;
};

export function ListingCard(props: Props) {
  const { initial, position, podiumList = false, showUses = false, compact = false,
    discovery = false, keepActionsVisible = false, picker, onAuthor } = props;
  const actions = useListingActions(props);
  const { row, detail, working, error, notice, refreshRequired, pendingRatingCopy, changeRating } = actions;
  const { shareId } = row;
  const router = useRouter();
  const styles = useStyles();
  const colors = useColors();
  const [expanded, setExpanded] = useState(Boolean(initial));
  const [copyOptions, setCopyOptions] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const loadError = <Notice message={error?.message ?? ''} action={error?.retryRead && !working
    ? { label: 'Retry', onPress: () => void actions.refresh() } : undefined} />;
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
    setCopyOptions(false);
    setExpanded(!expanded);
    if (!expanded) void actions.refresh();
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
    color={posterInk} disabled={working} onPress={actions.toggleFavourite} /> : null;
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
          <Button label="Use template" disabled={working} onPress={() => void actions.save(true)} />
          {!row.owned && <Button label={copyOptions ? 'Hide options' : 'Save or customize'} variant="secondary"
            disabled={working} onPress={() => setCopyOptions(!copyOptions)} />}
        </ButtonRow>
        {copyOptions && !row.owned && !saveToRate && <Button label="Save to phone" variant="secondary" disabled={working} onPress={() => void actions.save(false)} />}
        {copyOptions && !row.owned && !row.privateCopyId && <Button label="Save privately online" variant="secondary" disabled={working} onPress={actions.savePrivately} />}
        {copyOptions && !row.owned && <Button label="Customize a copy" variant="secondary" disabled={working}
          onPress={() => void actions.customize(id => router.push({ pathname: '/templates', params: { editPhone: id, picker } }))} />}
        <Button label="Share link" variant="ghost" onPress={() => void actions.share()} />
      </View>
      {canRate && <FormSection title="Your rating">
        {saveToRate ? (pendingRatingCopy ? (
          <Notice tone="info" message="Saved on this phone. Finish syncing to rate this template."
            action={{ label: 'Retry sync', disabled: working, onPress: () => void actions.saveForRating() }} />
        ) : <>
          <Text style={styles.body}>Save this template to leave a rating.</Text>
          <Button label="Save to phone to rate" variant="secondary" disabled={working} onPress={() => void actions.saveForRating()} />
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
        disabled={working} onPress={() => { actions.startReport(); setReporting(true); }} />}
    </View>}
    {working && <ActivityIndicator accessibilityLabel="Loading" />}
    {loadError}
    <Notice tone="success" message={notice} />
    {reporting && <SafetyReportDialog type="TEMPLATE" target={shareId} onClose={() => setReporting(false)}
      onUnavailable={() => {
        setReporting(false);
        void actions.reportUnavailable();
      }}
      onSent={() => { setReporting(false); actions.reportSent(); }} />}
  </View>;
}
