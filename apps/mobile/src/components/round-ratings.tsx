import { type ComponentRef, type ReactNode, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, Text, View, useWindowDimensions } from 'react-native';
import type { Round, RoundResults } from '@howuliking/api-client';
import { maxScore, ScoreIcon, scoreLabel, StarScore, starChoices } from '@/components/star-score';
import { Button, Card, Notice } from '@/components/ui';
import { testIds } from '@/test-ids';
import { themedStyles, spacing, typography } from '@/theme';

const ratings = [0, ...starChoices] as const;
type Questions = Round['questions'];

export function RoundBallot({ questions, scores, reviewing, busy, submissionPending, error, onScore, onReview, onSubmit }: {
  questions: Questions;
  scores: Record<string, number>;
  reviewing: boolean;
  busy: boolean;
  submissionPending: boolean;
  error: string;
  onScore: (id: string, score: number) => void;
  onReview: (value: boolean) => void;
  onSubmit: () => void;
}) {
  const styles = useStyles();
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const previousReview = useRef(reviewing);
  const answeredCount = questions.filter(({ id }) => scores[id] !== undefined).length;
  const canSubmit = questions.length > 0 && answeredCount === questions.length;

  useEffect(() => {
    if (reviewing === previousReview.current) return;
    previousReview.current = reviewing;
    const frame = requestAnimationFrame(() => {
      if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, 'focus');
    });
    return () => cancelAnimationFrame(frame);
  }, [reviewing]);

  return (
    <>
      <Text ref={heading} accessible accessibilityRole="header" style={styles.heading}>
        {reviewing ? 'Review your ratings' : 'Your ratings'}
      </Text>
      {!reviewing ? <Text accessibilityLiveRegion="polite" style={styles.note}>
        <Text style={styles.count}>{answeredCount}</Text> of <Text style={styles.count}>{questions.length}</Text> answered
      </Text> : null}
      <View>
        {questions.map((question, index) => {
          const score = scores[question.id];
          return (
            <View key={question.id} style={styles.question}>
              <Text accessibilityRole="header" style={styles.label}>{question.label}</Text>
              {reviewing
                ? score === undefined
                  ? <Text style={styles.note}>Unanswered</Text>
                  : <StarScore score={score} label={`Your rating for ${question.label}`} />
                : <RatingPicker question={question.label} position={index + 1} value={score}
                    onChange={(value) => onScore(question.id, value)} />}
            </View>
          );
        })}
      </View>
      {reviewing ? (
        <>
          <Text style={styles.note}>The host can see your name and scores.</Text>
          <Button label={busy ? 'Submitting…' : submissionPending ? 'Check submission' : 'Submit ratings'} testID={testIds.ballot.submit}
            onPress={onSubmit} disabled={!canSubmit} busy={busy} />
          <Notice message={error} />
          <Button label="Edit ratings" testID={testIds.ballot.edit} variant="ghost"
            onPress={() => onReview(false)} disabled={busy || submissionPending} />
        </>
      ) : (
        <Button label="Review ratings" testID={testIds.ballot.review} disabled={!canSubmit} onPress={() => onReview(true)} />
      )}
    </>
  );
}

function RatingPicker({ question, position, value, onChange }: {
  question: string;
  position: number;
  value?: number;
  onChange: (score: number) => void;
}) {
  const styles = useStyles();
  const { fontScale, width: screenWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const twoRows = (width || screenWidth - 2 * spacing.md) < ratings.length * Math.max(48, Math.ceil(22 * fontScale)) + 3 * (ratings.length - 1);

  return (
    <>
      <View accessible={false} accessibilityRole="radiogroup" accessibilityLabel={question} style={styles.ratingRow}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
        {ratings.map((score) => {
          const checked = value === score;
          return (
            <Pressable key={score} testID={testIds.ballot.score(position, score)} accessibilityRole="radio"
              accessibilityLabel={`${scoreLabel(score)} for ${question}`} accessibilityState={{ checked }}
              style={({ pressed }) => [styles.ratingButton, twoRows && styles.twoRows, checked && styles.ratingSelected, pressed && styles.pressed]}
              onPress={() => onChange(score)}>
              {score === 0
                ? <Text style={styles.ratingNumber}>{score}</Text>
                : <ScoreIcon filled={value !== undefined && score <= value} />}
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.selection}>{value === undefined ? 'Unanswered' : scoreLabel(value)}</Text>
    </>
  );
}

export function RatingSummary({ questions, summary, ownBallot, isHost, closed, afterParticipation }: {
  questions: Questions;
  summary: NonNullable<RoundResults['summary']>;
  ownBallot: RoundResults['ownBallot'];
  isHost: boolean;
  closed: boolean;
  afterParticipation?: ReactNode;
}) {
  const styles = useStyles();
  const aggregateVisible = isHost || summary.average != null;
  const averages = new Map(summary.questions?.map(({ questionId, average }) => [questionId, average]));
  const ownScores = new Map(ownBallot?.scores.map(({ questionId, score }) => [questionId, score]));

  return (
    <>
      <View style={styles.overall}>
        {summary.average != null
          ? <>
            <Text style={styles.note}>Overall average</Text>
            <StarScore score={summary.average} label="Overall average" average prominent testID={testIds.results.overall} />
          </>
          : <Text style={styles.summaryTitle}>{isHost ? 'No ratings yet' : 'Your rating is saved'}</Text>}
      </View>
      <Text style={styles.participation}>
        <Text style={styles.count}>{summary.votedCount}</Text> of <Text style={styles.count}>{summary.invitedCount}</Text> invited friends voted
      </Text>
      {afterParticipation}
      {(!isHost || summary.votedCount > 0) && <View>
        <Text accessibilityRole="header" style={styles.heading}>
          {aggregateVisible ? (closed ? 'Final results' : 'Live results') : 'Your scores'}
        </Text>
        {!aggregateVisible ? <Text style={styles.note}>{closed
          ? 'Group averages are private because fewer than three friends voted.'
          : 'Group averages appear after three friends vote.'}</Text> : null}
        {questions.map(({ id, label }, index) => {
          const average = averages.get(id);
          const ownScore = ownScores.get(id);
          return (
            <View style={styles.result} key={id}>
              <Text accessibilityRole="header" style={styles.label}>{label}</Text>
              {aggregateVisible && (average == null
                ? <Text style={styles.note}>No average yet</Text>
                : <StarScore score={average} label={`Average for ${label}`} average testID={testIds.results.question(index + 1)} />)}
              {ownScore !== undefined && (aggregateVisible
                ? <Text style={styles.note} accessibilityLabel={`Your rating for ${label}, ${ownScore} out of ${maxScore} stars`}>You {ownScore} / {maxScore}</Text>
                : <StarScore score={ownScore} label={`Your rating for ${label}`} testID={testIds.results.ownScore(index + 1)} />)}
            </View>
          );
        })}
      </View>}
    </>
  );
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
  question: { paddingVertical: spacing.sm, gap: spacing.xs, borderBottomWidth: 1, borderColor: colors.line },
  label: { ...typography.item, color: colors.ink },
  ratingRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 3 },
  ratingButton: { flexGrow: 1, flexBasis: 48, minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: 'transparent', borderRadius: 10 },
  twoRows: { flexBasis: '30%' },
  ratingSelected: { borderColor: colors.action, backgroundColor: colors.actionSoft },
  pressed: { opacity: 0.68 },
  ratingNumber: { ...typography.heading, color: colors.ink },
  selection: { ...typography.caption, color: colors.muted, marginTop: 1 },
  overall: { marginTop: spacing.sm },
  participation: { ...typography.caption, color: colors.muted, marginTop: spacing.xs, marginBottom: spacing.md },
  count: { fontWeight: '700', fontVariant: ['tabular-nums'], color: colors.ink },
  summaryTitle: { ...typography.heading, color: colors.ink },
  result: { gap: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: 1, borderColor: colors.line },
  flex: { flex: 1 },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
  heading: { ...typography.heading, color: colors.ink },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.sm },
}));
