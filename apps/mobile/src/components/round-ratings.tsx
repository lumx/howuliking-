import { useState } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import type { Round, RoundResults } from '@howuliking/api-client';
import { maxScore, ScoreIcon, StarScore, starChoices } from '@/components/star-score';
import { Card, Divider } from '@/components/ui';
import { testIds } from '@/test-ids';
import { radius, themedStyles, spacing, typography, useColors } from '@/theme';

const ratings = [0, ...starChoices] as const;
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
        {index > 0 && <Divider />}
        {reviewing ? <RatingRow question={label} score={score} /> : (
          <View style={styles.question}>
            <View style={styles.questionHeading}>
              <Text accessibilityRole="header" style={[styles.label, styles.flex]}>{label}</Text>
              {score === undefined ? <Text style={styles.selection}>Unanswered</Text>
                : <RatingValue score={score} label={`Your rating for ${label}`} />}
            </View>
            <RatingPicker question={label} position={index + 1} value={score} disabled={disabled}
              onChange={(value) => onScore(id, value)} />
          </View>
        )}
      </View>;
    })}
  </View>;
}

function RatingPicker({ question, position, value, disabled, onChange }: {
  question: string;
  position: number;
  value?: number;
  disabled: boolean;
  onChange: (score: number) => void;
}) {
  const styles = useStyles();
  const { fontScale, width: screenWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const availableWidth = width || screenWidth - 2 * spacing.md;
  const twoRows = availableWidth - 2 * spacing.xs < ratings.length * Math.max(48, Math.ceil(30 * fontScale)) + 3 * (ratings.length - 1);

  return (
    <View accessible={false} accessibilityRole="radiogroup" accessibilityLabel={question} style={styles.ratingRow}
      onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      {ratings.map((score) => {
        const checked = value === score;
        return (
          <Pressable key={score} testID={testIds.ballot.score(position, score)} accessibilityRole="radio"
            accessibilityLabel={`${score} out of ${maxScore} for ${question}`} accessibilityState={{ checked, disabled }}
            style={({ pressed }) => [styles.ratingButton, twoRows && styles.twoRows, checked && styles.ratingSelected, pressed && styles.pressed]}
            disabled={disabled} onPress={() => onChange(score)}>
            {score > 0 && <ScoreIcon filled={false} size={13} />}
            <Text accessible={false} style={[styles.ratingNumber, checked && styles.selectedNumber]}>{score}</Text>
          </Pressable>
        );
      })}
    </View>
  );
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
    <View style={[styles.scoreboard, stacked && styles.stackedScoreboard]}>
      <View style={!stacked && styles.metric}>
        {summary.average != null ? <>
          <Text style={styles.note}>Overall average</Text>
          <RatingValue score={summary.average} label="Overall average" average prominent testID={testIds.results.overall} />
        </> : isHost ? <Text style={styles.summaryTitle}>No ratings yet</Text> : <>
          <Text style={styles.note}>Your ballot</Text>
          <Text style={styles.summaryTitle}>Saved</Text>
        </>}
      </View>
      <View style={!stacked && styles.metric}>
        <Text style={styles.note}>Participation</Text>
        <Text accessible accessibilityLabel={`${summary.votedCount} of ${summary.invitedCount} ${participation}`} style={styles.participation}>
          <Text style={styles.count}>{summary.votedCount} of {summary.invitedCount}</Text>{'\n'}{participation}
        </Text>
      </View>
    </View>
  );
}

function RatingRow({ question, score, average, testID }: {
  question: string;
  score?: number | null;
  average?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const { fontScale } = useWindowDimensions();
  return <View style={[styles.ratingReadRow, fontScale > 1.5 && styles.stackedRow]}>
    <Text accessibilityRole="header" style={[styles.label, fontScale <= 1.5 && styles.flex]}>{question}</Text>
    {score == null ? <Text style={styles.selection}>{average ? 'No average yet' : 'Unanswered'}</Text>
      : <RatingValue score={score} label={average ? `Average for ${question}` : `Your rating for ${question}`}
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
      {questions.map(({ id, label }, index) => <View key={id}>
        {index > 0 && <Divider />}
        <RatingRow question={label} score={ownScores.get(id)} testID={testIds.results.ownScore(index + 1)} />
      </View>)}
      <Text style={styles.note}>{hostName} can see your name and scores.</Text>
    </View> : null}
    {showAverages ? <View style={styles.results}>
      <Text accessibilityRole="header" style={styles.heading}>
        {isHost ? closed ? 'Final results' : 'Live results' : 'Group averages'}
      </Text>
      {questions.map(({ id, label }, index) => <View key={id}>
        {index > 0 && <Divider />}
        <RatingRow question={label} score={averages.get(id)} average testID={testIds.results.question(index + 1)} />
      </View>)}
    </View> : null}
  </>;
}

export function IndividualRating({ questions, ballot }: {
  questions: Questions;
  ballot: NonNullable<RoundResults['ballots']>[number];
}) {
  const styles = useStyles();
  const { voter, scores } = ballot;
  const byQuestion = new Map(scores.map(({ questionId, score }) => [questionId, score]));
  return (
    <Card>
      <Text style={styles.label}>{voter.displayName}</Text>
      {questions.map((question) => <View key={question.id} style={styles.row}>
        <Text style={[styles.note, styles.flex]}>{question.label}</Text>
        {byQuestion.has(question.id)
          ? <StarScore score={byQuestion.get(question.id)!} label={`Rating for ${question.label}`} />
          : <Text style={styles.note}>Unanswered</Text>}
      </View>)}
    </Card>
  );
}

const useStyles = themedStyles((colors) => ({
  ballotQuestions: { marginBottom: spacing.sm },
  question: { paddingVertical: spacing.sm, gap: spacing.sm },
  questionHeading: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  label: { ...typography.item, color: colors.ink },
  ratingRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 3, padding: spacing.xs, borderRadius: radius.control, backgroundColor: colors.inset },
  ratingButton: { flexDirection: 'row', gap: 2, flexGrow: 1, flexBasis: 48, minWidth: 48, minHeight: 48,
    alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent', borderRadius: radius.control - 2 },
  twoRows: { flexBasis: '30%' },
  ratingSelected: { borderColor: colors.action, backgroundColor: colors.actionSoft },
  pressed: { opacity: 0.68 },
  ratingNumber: { ...typography.body, color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  selectedNumber: { color: colors.action },
  selection: { ...typography.caption, color: colors.muted, maxWidth: '45%', textAlign: 'right' },
  ratingValue: { ...typography.item, color: colors.ink, fontWeight: '700', fontVariant: ['tabular-nums'] },
  scoreboard: { borderTopWidth: 1, borderTopColor: colors.line, paddingTop: spacing.sm, flexDirection: 'row', gap: spacing.md },
  stackedScoreboard: { flexDirection: 'column' },
  metric: { flex: 1, minWidth: 0 },
  overallScale: { ...typography.caption, lineHeight: undefined, color: colors.muted },
  overallValue: { fontSize: 42, fontWeight: '800', fontVariant: ['tabular-nums'] },
  participation: { ...typography.caption, lineHeight: undefined, color: colors.ink },
  count: { ...typography.title, lineHeight: undefined, fontWeight: '800', fontVariant: ['tabular-nums'] },
  summaryTitle: { ...typography.heading, color: colors.ink, fontWeight: '800' },
  threshold: { ...typography.body, color: colors.muted, marginBottom: spacing.md },
  results: { marginBottom: spacing.md },
  flex: { flex: 1 },
  note: { ...typography.caption, color: colors.muted },
  heading: { ...typography.section, color: colors.ink },
  ratingReadRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingVertical: spacing.sm },
  stackedRow: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.sm },
}));
