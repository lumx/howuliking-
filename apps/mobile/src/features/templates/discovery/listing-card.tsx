import { recordedRounds } from '../recorded-rounds';
import { TemplateQuestions } from '../template-questions';
import { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useListingActions, type ListingOptions } from './use-listing-actions';
import { averageFormat } from '@/score-format';
import {
  ActionFooter, Button, Dialog, FormSection, GalleryIcon, IconButton, Notice, RowGroup, ScreenHeader, ScreenModal, ScrollScreen, StarPicker,
} from '@/design-system/ui';
import { SafetyReportDialog } from '@/features/moderation/safety-report-dialog';
import { TemplateHighlight, templatePosterInk, type TemplatePosition } from '@/features/templates/listing-podium';
import { TemplateCover, TemplateThumbnail } from '@/features/templates/template-art';
import { TemplateTags } from '@/features/templates/template-tags';
import { TemplateFavouriteButton } from '@/features/templates/template-favourite';
import { useColors } from '@/design-system/tokens';
import { useStyles } from './styles';
import { ratingSummary, roundedRating, type CardProps } from './constants';

type Props = CardProps & ListingOptions & {
  position?: TemplatePosition;
  podiumList?: boolean;
  showUses?: boolean;
  discovery?: boolean;
};

export function ListingCard(props: Props) {
  const { initial, position, podiumList = false, showUses = false,
    discovery = false, picker, onAuthor } = props;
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
  const [options, setOptions] = useState(false);
  const [savingCopy, setSavingCopy] = useState(false);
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
  const saveToRate = canRate && !row.saved;
  const uses = recordedRounds(row.useCount);
  const label = [position && showUses && row.useCount > 0 && `Rank ${position}`, row.name, count,
    rating, showUses && uses].filter(Boolean).join(', ');
  const togglePreview = () => {
    setOptions(false);
    setAllQuestions(false);
    setExpanded(!expanded);
    if (!expanded) void actions.refresh();
  };
  const shortenPreview = detail && detail.questions.length > 3;
  const rankUses = podiumList && showUses ? row.useCount : undefined;
  const posterInk = templatePosterInk(position);
  const posterText = posterInk && { color: posterInk };
  const detailText = [styles.meta, posterText];
  const cardDetail = <View style={styles.detailRow}>
    <Text style={[...detailText, styles.shrink]}>{count}</Text>
    {row.listed && (row.ratingCount ? <View style={styles.rating}>
      <GalleryIcon name="star" size={14} color={posterInk ?? colors.muted} />
      <Text style={detailText}>{averageFormat.format(roundedRating(row.starSum, row.ratingCount))}</Text>
      <Text style={detailText}>({row.ratingCount.toLocaleString()})</Text>
    </View> : <Text style={detailText}>Unrated</Text>)}
  </View>;
  const usesLine = <Text style={detailText}>{uses}</Text>;
  const favouriteCount = `${row.favouriteCount} ${row.favouriteCount === 1 ? 'favourite' : 'favourites'}`;
  const stats = showUses ? favouriteCount : `${uses} · ${favouriteCount}`;
  const useButton = <Button label={actions.opening ? 'Opening…' : 'Use in a round'} busy={actions.opening} disabled={working} onPress={() => void actions.save(true)} />;
  const favourite = row.listed ? <TemplateFavouriteButton name={row.name} favourited={row.favourited}
    color={posterInk} disabled={working} onPress={actions.toggleFavourite} /> : null;
  return <View style={[styles.card, !initial && !position && styles.listCard, !initial && expanded && styles.openCard]}>
    {!initial && (position ? <TemplateHighlight position={position} showMedal={showUses} template={row} title={row.name} useCount={rankUses}
      detail={cardDetail} expanded={expanded} discovery={discovery}
      preview={{ label, onPress: togglePreview, disabled: working, trailingAction: favourite }}>
      {!podiumList && showUses && usesLine}
    </TemplateHighlight> : <View style={styles.summaryRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={label}
        accessibilityHint={expanded ? 'Close preview' : 'Preview questions'} accessibilityState={{ expanded, disabled: working }}
        disabled={working} style={({ pressed }) => [styles.summary, pressed && styles.pressed]} onPress={togglePreview}>
        <View style={styles.fill}>
          <Text style={styles.heading}>{row.name}</Text>
          {cardDetail}
          {showUses && usesLine}
        </View>
        <TemplateThumbnail template={row} />
      </Pressable>
      {favourite}
    </View>)}
    {expanded && detail && <View style={[styles.metadata, !initial && styles.previewInset]}>
      {initial && <TemplateCover template={row} title={row.name} count={detail.questions.length} />}
      {(author || (initial && favourite)) && <View style={styles.summaryRow}>
        <Text style={[styles.meta, styles.creator]}>{author}</Text>
        {initial && favourite}
      </View>}
      {description ? <Text style={styles.body}>{description}</Text> : null}
      {rating && initial && <Text style={styles.meta}>{rating}</Text>}
      {row.listed && <Text style={styles.meta}>{stats}</Text>}
      <TemplateTags ids={row.tagIds} />
    </View>}
    {expanded && detail && <View style={[styles.expandedContent, !initial && styles.previewInset]}>
      <TemplateQuestions prompts={shortenPreview ? detail.questions.slice(0, 3) : detail.questions} />
      {shortenPreview && <Button variant="ghost" label={`Show all ${detail.questions.length} questions`}
        onPress={() => setAllQuestions(true)} />}
      <View style={styles.summaryRow}>
        <View style={styles.fill}>{useButton}</View>
        <IconButton label={`More options for ${row.name}`} icon="ellipsis-horizontal" expanded={options}
          disabled={working} onPress={() => setOptions(!options)} />
      </View>
      {options && <RowGroup>
        {!row.owned && !pendingRatingCopy && !saveToRate && <Button label="Save a copy" variant="secondary" disabled={working}
          onPress={() => { setOptions(false); setSavingCopy(true); }} />}
        {!row.owned && <Button label="Customize a copy" variant="ghost" disabled={working} onPress={() => {
          setOptions(false);
          void actions.customize(id => router.push({ pathname: '/templates', params: { editPhone: id, picker } }));
        }} />}
        <Button label="Share link" variant="ghost" disabled={working} onPress={() => {
          setOptions(false);
          void actions.share();
        }} />
        {author && onAuthor && (initial || !row.owned) && <Button label="More by this creator" variant="ghost" disabled={working} onPress={() => {
          setOptions(false);
          onAuthor(row.author);
        }} />}
        {detail.sourceShareId && <Button label={'Based on ' + detail.sourceTitle} variant="ghost" disabled={working} onPress={() => {
          setOptions(false);
          router.push({ pathname: '/t/[id]', params: { id: detail.sourceShareId!, picker } });
        }} />}
        {!row.owned && <Button label="Report" accessibilityLabel={`Report template ${row.name}`} variant="ghost" disabled={working} onPress={() => {
          setOptions(false);
          actions.startReport();
          setReporting(true);
        }} />}
      </RowGroup>}
      {canRate && <FormSection title="Your rating">
        {saveToRate ? (pendingRatingCopy ? (
          <Notice tone="info" message="Saved on this phone. Finish syncing to rate this template."
            action={{ label: 'Retry sync', disabled: working, onPress: () => void actions.saveForRating() }} />
        ) : <>
          <Text style={styles.body}>Save this template to leave a rating.</Text>
          <Button label="Save a copy" variant="secondary" disabled={working} onPress={() => setSavingCopy(true)} />
        </>) : <>
          <StarPicker label={row.name} value={row.myRating} disabled={working} onChange={changeRating} />
          {row.myRating && <Button label="Remove rating" variant="ghost" disabled={working} onPress={() => changeRating()} />}
        </>}
      </FormSection>}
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
    {savingCopy && <Dialog title="Save a copy" onClose={() => setSavingCopy(false)}>
      <Button label="Save on this phone" disabled={working} onPress={() => {
        setSavingCopy(false);
        if (saveToRate) void actions.saveForRating();
        else void actions.save(false);
      }} />
      {!row.privateCopyId && <Button label="Save privately to my account" variant="secondary" disabled={working} onPress={() => {
        setSavingCopy(false);
        void actions.savePrivately();
      }} />}
    </Dialog>}
    {reporting && <SafetyReportDialog type="TEMPLATE" target={shareId} onClose={() => setReporting(false)}
      onUnavailable={() => {
        setReporting(false);
        void actions.reportUnavailable();
      }}
      onSent={() => { setReporting(false); actions.reportSent(); }} />}
  </View>;
}
