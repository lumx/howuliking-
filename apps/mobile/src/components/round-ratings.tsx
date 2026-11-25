import { Text, View, useWindowDimensions } from 'react-native';
import type { Round, RoundResults } from '@howuliking/api-client';
import { maxScore, StarPicker } from '@/components/star-score';
import { testIds } from '@/test-ids';
import { themedStyles, spacing, typography, useColors } from '@/theme';

const averageFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
type Questions = Round['questions'];
type Summary = NonNullable<RoundResults['summary']>;

export function RoundBallot({ questions, scores, reviewing, disabled, onScore }: {
  questions: Questions;
  scores: Record<string, number>;
  reviewing: boolean;
  disabled: boolean;
  onScore: (id: string, score: number) => void;
}) {
  const styles = useStyles();
  return <View style={styles.ballotQuestions}>
    {questions.map(({ id, label }, index) => {
      const score = scores[id];
      return <View key={id}>
        {reviewing ? <RatingRow question={label} score={score} /> : (
          <View style={styles.question}>
            <View style={styles.questionHeading}>
              <Text accessibilityRole="header" style={[styles.label, styles.flex]}>{label}</Text>
              {score === undefined ? <Text style={styles.selection}>Unanswered</Text>
                : null}
            </View>
            <StarPicker label={label} allowZero testID={(value) => testIds.ballot.score(index + 1, value)} value={score} disabled={disabled}
              onChange={(value) => onScore(id, value)} />
          </View>
        )}
      </View>;
    })}
  </View>;
}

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

export function RatingScoreboard({ summary, isHost }: { summary: Summary; isHost: boolean }) {
  const styles = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const stacked = (width - 4 * spacing.md) / fontScale < 288;
  const participation = summary.invitedCount === 1 ? 'invited friend voted' : 'invited friends voted';
  return (
    <View>
      <View style={styles.rule} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.dashedRule} />
      </View>
      <View style={[styles.scoreboard, stacked && styles.stackedScoreboard]}>
        <View style={!stacked && styles.metric}>
          {summary.average != null ? <>
            <Text style={styles.metricLabel}>Overall average</Text>
            <RatingValue score={summary.average} label="Overall average" average prominent testID={testIds.results.overall} />
          </> : isHost ? <Text style={styles.summaryTitle}>No ratings yet</Text> : <>
            <Text style={styles.metricLabel}>Your ballot</Text>
            <Text style={styles.summaryTitle}>Saved</Text>
          </>}
        </View>
        <View style={!stacked && styles.metric}>
          <Text style={styles.metricLabel}>Participation</Text>
          <View accessible accessibilityLabel={`${summary.votedCount} of ${summary.invitedCount} ${participation}`} style={styles.participation}>
            <Text style={styles.count}>{summary.votedCount} of {summary.invitedCount}</Text>
            <Text style={styles.note}>{participation}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

function RatingRow({ question, score, average, testID, author }: {
  question: string;
  author?: string;
  score?: number | null;
  average?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const { fontScale } = useWindowDimensions();
  return <View style={[styles.ratingReadRow, fontScale > 1.5 && styles.stackedRow]}>
    <Text accessibilityRole="header" style={[styles.label, fontScale <= 1.5 && styles.flex]}>{question}</Text>
    {score == null ? <Text style={styles.selection}>{average ? 'No average yet' : 'Unanswered'}</Text>
      : <RatingValue score={score} label={average ? `Average for ${question}` : author ? `${author}’s rating for ${question}` : `Your rating for ${question}`}
          average={average} testID={testID} />}
  </View>;
}

export function RatingSummary({ questions, summary, ownBallot, hostName, isHost, closed }: {
  questions: Questions;
  summary: Summary;
  ownBallot: RoundResults['ownBallot'];
  hostName: string;
  isHost: boolean;
  closed: boolean;
}) {
  const styles = useStyles();
  const showAverages = isHost ? summary.votedCount > 0 : summary.average != null;
  const averages = new Map(summary.questions?.map(({ questionId, average }) => [questionId, average]));
  const ownScores = new Map(ownBallot?.scores.map(({ questionId, score }) => [questionId, score]));

  return <>
    {!isHost && !showAverages ? <Text style={styles.threshold}>{closed
      ? 'Group averages are private because fewer than three friends voted.'
      : 'Group averages appear after three friends vote.'}</Text> : null}
    {!isHost && ownBallot ? <View style={styles.results}>
      <Text accessibilityRole="header" style={styles.heading}>Your ratings</Text>
      {questions.map(({ id, label }, index) => <RatingRow key={id}
        question={label} score={ownScores.get(id)} testID={testIds.results.ownScore(index + 1)} />)}
      <Text style={[styles.note, styles.privacy]}>{hostName} can see your name and scores.</Text>
    </View> : null}
    {showAverages ? <View style={styles.results}>
      <Text accessibilityRole="header" style={styles.heading}>
        {isHost ? closed ? 'Final results' : 'Live results' : 'Group averages'}
      </Text>
      {questions.map(({ id, label }, index) => <RatingRow key={id}
        question={label} score={averages.get(id)} average testID={testIds.results.question(index + 1)} />)}
    </View> : null}
  </>;
}

export function IndividualRating({ questions, ballot }: {
  questions: Questions;
  ballot: NonNullable<RoundResults['ballots']>[number];
}) {
  const byQuestion = new Map(ballot.scores.map(({ questionId, score }) => [questionId, score]));
  return <View>{questions.map(({ id, label }) =>
    <RatingRow key={id} question={label} score={byQuestion.get(id)} author={ballot.voter.displayName} />)}</View>;
}

const useStyles = themedStyles((colors) => ({
  ballotQuestions: { marginBottom: spacing.sm },
  question: { paddingVertical: 7, gap: 6 },
  questionHeading: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  label: { ...typography.item, fontSize: 16, lineHeight: 20, fontWeight: '700', color: colors.ink },
  selection: { ...typography.caption, fontSize: 12, fontWeight: '700', color: colors.muted, maxWidth: '45%', textAlign: 'right' },
  ratingValue: { ...typography.caption, color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rule: { height: 1, overflow: 'hidden' },
  dashedRule: { height: 6, borderStyle: 'dashed', borderWidth: 1, borderColor: colors.line },
  scoreboard: { paddingTop: 12, flexDirection: 'row', gap: 12 },
  stackedScoreboard: { flexDirection: 'column' },
  metric: { flex: 1, minWidth: 0 },
  overallScale: { ...typography.caption, lineHeight: undefined, color: colors.muted },
  overallValue: { fontSize: 42, fontWeight: '800', letterSpacing: -3.5, fontVariant: ['tabular-nums'] },
  participation: { gap: spacing.xs },
  count: { ...typography.title, color: colors.ink, fontSize: 27, lineHeight: 30, letterSpacing: -1, fontWeight: '800', fontVariant: ['tabular-nums'] },
  summaryTitle: { ...typography.item, color: colors.ink, fontWeight: '800' },
  threshold: { ...typography.caption, color: colors.muted, marginBottom: spacing.md, padding: 12,
    backgroundColor: colors.paper, borderRadius: 9, borderWidth: 1, borderColor: colors.line },
  results: { marginBottom: spacing.md },
  flex: { flex: 1 },
  note: { ...typography.caption, color: colors.muted },
  heading: { ...typography.section, color: colors.ink, fontSize: 18, fontWeight: '700', letterSpacing: -0.65 },
  metricLabel: { ...typography.caption, fontSize: 12, fontWeight: '700', color: colors.ink, marginBottom: spacing.xs },
  privacy: { marginTop: spacing.sm },
  ratingReadRow: { flexDirection: 'row', alignItems: 'baseline', minHeight: 42, gap: spacing.sm,
    paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.line },
  stackedRow: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.xs },
}));
