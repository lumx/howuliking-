import { memo, type ComponentRef } from 'react';
import { Platform, Text, View, useWindowDimensions } from 'react-native';
import type { Round, RoundResults } from '@howuliking/api-client';
import { Divider, maxScore, RowGroup, StarPicker } from '@/design-system/ui';
import { testIds } from '@/test-ids';
import { listRowInsets, radius, themedStyles, spacing, typography, useColors } from '@/design-system/tokens';
import { averageFormat } from '@/score-format';

type Questions = Round['questions'];
type Summary = NonNullable<RoundResults['summary']>;

type QuestionAnchor = (id: string, node: ComponentRef<typeof View> | null) => void;

export function RoundBallot({ questions, scores, reviewing, disabled, onScore, register, guideRating }: {
  register?: QuestionAnchor;
  guideRating?: boolean;
  questions: Questions;
  scores: Record<string, number>;
  reviewing: boolean;
  disabled: boolean;
  onScore: (id: string, score: number) => void;
}) {
  const styles = useStyles();
  if (reviewing) return <RowGroup>
    {questions.map(({ id, label }) => <RatingRow key={id} question={label} score={scores[id]} />)}
  </RowGroup>;
  const firstMissing = guideRating ? questions.findIndex(({ id }) => scores[id] === undefined) : -1;
  return <View style={styles.ballotQuestions}>
    {questions.map(({ id, label }, index) => <BallotQuestion key={id} id={id} label={label}
      index={index} register={register} highlighted={index === firstMissing} score={scores[id]} disabled={disabled} onScore={onScore} />)}
  </View>;
}

const BallotQuestion = memo(function BallotQuestion({ id, label, index, score, disabled, onScore, register, highlighted }: {
  register?: QuestionAnchor;
  highlighted?: boolean;
  id: string;
  label: string;
  index: number;
  score?: number;
  disabled: boolean;
  onScore: (id: string, score: number) => void;
}) {
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const stacked = (width - 2 * spacing.md) / fontScale < 250;
  return <>
    {index > 0 && <Divider />}
    <View ref={node => register?.(id, node)} collapsable={false} style={styles.questionControls}>
      <View style={[styles.questionHeading, stacked && styles.stackedRow]}>
        <Text accessible accessibilityRole="header" style={[styles.label, !stacked && styles.flex]}>{label}</Text>
        {score === undefined ? <Text style={[styles.selection, !stacked && styles.selectionColumn, highlighted && styles.next]}>
          {highlighted ? 'Rate this question' : 'Not rated'}
        </Text>
          : <RatingValue score={score} label={`Your rating for ${label}`} />}
      </View>
      <StarPicker label={label} allowZero testID={value => testIds.ballot.score(index + 1, value)}
        value={score} disabled={disabled} onChange={value => onScore(id, value)} />
    </View>
  </>;
});

function RatingValue({ score, label, average, prominent, testID }: {
  score: number;
  label: string;
  average?: boolean;
  prominent?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const number = average ? averageFormat.format(score) : String(score);
  const scoreColor = score >= 4 ? colors.scoreHigh : score < 2.5 ? colors.scoreLow : colors.ink;
  return (
    <Text accessible accessibilityLabel={`${label}, ${number} out of ${maxScore} stars`} testID={testID}
      style={prominent ? styles.overallScale : styles.ratingValue}>
      {prominent ? <Text style={[styles.overallValue, { color: scoreColor }]}>{number}</Text> : number}
      {` / ${maxScore}`}
    </Text>
  );
}

export function RatingScoreboard({ summary, isHost, closed }: { summary: Summary; isHost: boolean; closed: boolean }) {
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const stacked = (width - 4 * spacing.md) / fontScale < 288;
  const participation = summary.invitedCount === 1 ? 'invited friend voted' : 'invited friends voted';
  // Voters reach results with a saved ballot, even while the summary worker is catching up.
  const countPending = !isHost && summary.votedCount === 0;
  if (summary.average == null) return <View style={styles.pendingSummary}>
    <Divider />
    <View style={styles.pendingRow}>
      <Text style={styles.summaryTitle}>{isHost ? 'No ratings yet' : 'Ratings saved'}</Text>
      {countPending ? <Text style={styles.note}>Updating count…</Text> :
        <Text style={styles.metricLabel}>{summary.votedCount} of {summary.invitedCount} voted</Text>}
    </View>
    {!isHost && <Text style={styles.note}>
      {closed ? 'Fewer than three friends voted. Group averages stay private.' : 'Group averages need three votes.'}
    </Text>}
  </View>;
  return (
    <View>
      <Divider />
      <View style={[styles.scoreboard, stacked && styles.stackedScoreboard]}>
        <View style={[styles.metric, !stacked && styles.metricColumn]}>
          <Text style={styles.metricLabel}>Overall average</Text>
          <RatingValue score={summary.average} label="Overall average" average prominent testID={testIds.results.overall} />
        </View>
        <View style={[styles.metric, !stacked && styles.metricColumn]}>
          <Text style={styles.metricLabel}>Participation</Text>
          {countPending ? <Text style={styles.note}>Updating count…</Text> :
            <View accessible accessibilityLabel={`${summary.votedCount} of ${summary.invitedCount} ${participation}`} style={styles.participation}>
              <Text style={styles.count}>{summary.votedCount} of {summary.invitedCount}</Text>
              <Text style={styles.note}>{participation}</Text>
            </View>}
        </View>
      </View>
    </View>
  );
}

export function RoundHighlight({ questions, summary }: { questions: Questions; summary: Summary }) {
  const styles = useStyles();
  const values = new Map(summary.questions?.map(({ questionId, average }) => [questionId, average]));
  const rated = questions.flatMap(({ id, label }) => {
    const score = values.get(id);
    return score == null ? [] : [{ id, label, score }];
  });
  if (!summary.votedCount || !rated.length) return null;
  const best = Math.max(...rated.map(({ score }) => score));
  const leaders = rated.filter(({ score }) => score === best);
  return <View style={styles.highlight}>
    <Text accessibilityRole="header" style={styles.metricLabel}>
      {leaders.length === 1 ? 'Highest-rated question' : 'Tied for highest'}
    </Text>
    {leaders.map(({ id, label }) => <Text key={id} style={styles.label}>{label}</Text>)}
    <RatingValue score={best} label="Highest question average" average />
  </View>;
}

function RatingRow({ question, score, average, testID, author }: {
  question: string;
  author?: string;
  score?: number | null;
  average?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const stacked = (width - 2 * spacing.md) / fontScale < 250;
  return <View style={[styles.ratingReadRow, stacked && styles.stackedRow]}>
    <Text accessibilityRole="header" style={[styles.label, !stacked && styles.flex]}>{question}</Text>
    {score == null ? <Text style={[styles.selection, !stacked && styles.selectionColumn]}>{average ? 'No average yet' : 'Not rated'}</Text>
      : <RatingValue score={score} label={average ? `Average for ${question}` : author ? `${author}’s rating for ${question}` : `Your rating for ${question}`}
          average={average} testID={testID} />}
  </View>;
}

export function RatingSummary({ questions, summary, ownBallot, hostName, isHost, closed }: {
  questions: Questions;
  summary?: Summary;
  ownBallot: RoundResults['ownBallotDetails'];
  hostName: string;
  isHost: boolean;
  closed: boolean;
}) {
  const styles = useStyles();
  const showAverages = summary && (isHost ? summary.votedCount > 0 : summary.average != null);
  if (!showAverages && (isHost || !ownBallot)) return null;
  const averages = new Map(summary?.questions?.map(({ questionId, average }) => [questionId, average]));
  const ownScores = new Map(ownBallot?.scores.map(({ questionId, score }) => [questionId, score]));

  return <View style={styles.summary}>
    {!isHost && ownBallot ? <View style={styles.results}>
      <Text accessibilityRole="header" style={styles.heading}>Your ratings</Text>
      <RowGroup>
        {questions.map(({ id, label }, index) => <RatingRow key={id}
          question={label} score={ownScores.get(id)} testID={testIds.results.ownScore(index + 1)} />)}
      </RowGroup>
      <Text style={styles.note}>{hostName} can see your name and scores.</Text>
    </View> : null}
    {showAverages ? <View style={styles.results}>
      {!isHost && ownBallot ? <Divider /> : null}
      <Text accessibilityRole="header" style={styles.heading}>
        {isHost ? closed ? 'Final results' : 'Live results' : 'Group averages'}
      </Text>
      <RowGroup>
        {questions.map(({ id, label }, index) => <RatingRow key={id}
          question={label} score={averages.get(id)} average testID={testIds.results.question(index + 1)} />)}
      </RowGroup>
    </View> : null}
  </View>;
}

export function IndividualRating({ questions, ballot }: {
  questions: Questions;
  ballot: NonNullable<RoundResults['ballots']>[number];
}) {
  const byQuestion = new Map(ballot.scores.map(({ questionId, score }) => [questionId, score]));
  return <RowGroup>{questions.map(({ id, label }) =>
    <RatingRow key={id} question={label} score={byQuestion.get(id)} author={ballot.voter.displayName} />)}</RowGroup>;
}

const useStyles = themedStyles((colors) => ({
  highlight: { backgroundColor: colors.actionSoft, borderRadius: radius.surface, padding: spacing.md, gap: spacing.xs },
  ballotQuestions: { gap: spacing.sm + spacing.xs },
  questionControls: { gap: spacing.sm },
  questionHeading: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  label: { ...typography.item, fontSize: 16, lineHeight: 20, fontWeight: '700', color: colors.ink },
  selection: { ...typography.caption, color: colors.muted },
  next: { ...typography.item, color: colors.action, fontWeight: '700' },
  selectionColumn: { maxWidth: '45%', textAlign: 'right' },
  ratingValue: { ...typography.caption, color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pendingSummary: { gap: spacing.sm },
  pendingRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  scoreboard: { paddingTop: spacing.md, flexDirection: 'row', gap: spacing.md },
  stackedScoreboard: { flexDirection: 'column' },
  metric: { gap: spacing.xs },
  metricColumn: { flex: 1, minWidth: 0 },
  overallScale: { ...typography.caption, lineHeight: undefined, color: colors.muted },
  overallValue: { fontSize: 42, fontWeight: '800', letterSpacing: Platform.OS === 'android' ? 0 : -3.5, fontVariant: ['tabular-nums'] },
  participation: { gap: spacing.xs },
  count: { ...typography.title, color: colors.ink, fontSize: 27, lineHeight: 30, letterSpacing: Platform.OS === 'android' ? 0 : -1, fontWeight: '800', fontVariant: ['tabular-nums'] },
  summaryTitle: { ...typography.item, color: colors.ink, fontWeight: '800' },
  summary: { gap: spacing.lg },
  results: { gap: spacing.sm },
  flex: { flex: 1 },
  note: { ...typography.caption, color: colors.muted },
  heading: { ...typography.section, color: colors.ink },
  metricLabel: { ...typography.caption, fontWeight: '700', color: colors.ink },
  ratingReadRow: { ...listRowInsets, flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: spacing.sm,
    paddingVertical: spacing.sm },
  stackedRow: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.xs },
}));
