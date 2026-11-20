import { Pressable, Text, View } from 'react-native';
import type { Round, RoundResults } from '@howuliking/api-client';
import { maxScore, ScoreIcon, scoreLabel, StarScore, starChoices } from '@/components/star-score';
import { Button, Card } from '@/components/ui';
import { testIds } from '@/test-ids';
import { themedStyles, spacing, typography } from '@/theme';

const ratings = [0, ...starChoices] as const;
type Questions = Round['questions'];

export function RoundBallot({ questions, scores, reviewing, busy, submissionPending, onScore, onReview, onSubmit }: {
  questions: Questions;
  scores: Record<string, number>;
  reviewing: boolean;
  busy: boolean;
  submissionPending: boolean;
  onScore: (id: string, score: number) => void;
  onReview: (value: boolean) => void;
  onSubmit: () => void;
}) {
  const styles = useStyles();
  const answeredCount = questions.filter(({ id }) => scores[id] !== undefined).length;
  const canSubmit = questions.length > 0 && answeredCount === questions.length;

  return (
    <>
      <Text accessibilityRole="header" style={styles.heading}>{reviewing ? 'Review your ratings' : 'Rate this round'}</Text>
      <Text style={styles.note}>The host can see your name and scores.</Text>
      {reviewing ? null : (
        <>
          <Text style={styles.note}>Tap a star or choose 0 for each question.</Text>
          <Text accessibilityLiveRegion="polite" style={styles.progress}>
            {answeredCount} of {questions.length} answered
          </Text>
        </>
      )}
      <Card>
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
      </Card>
      {reviewing ? (
        <>
          <Button label={busy ? 'Submitting…' : submissionPending ? 'Check submission' : 'Submit ratings'} testID={testIds.ballot.submit}
            onPress={onSubmit} disabled={busy || !canSubmit} />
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

  return (
    <>
      <View accessibilityRole="radiogroup" style={styles.ratingRow}>
        {ratings.map((score) => {
          const checked = value === score;
          return (
            <Pressable key={score} testID={testIds.ballot.score(position, score)} accessibilityRole="radio"
              accessibilityLabel={`${scoreLabel(score)} for ${question}`} accessibilityState={{ checked }}
              style={({ pressed }) => [styles.ratingButton, checked && styles.ratingSelected, pressed && styles.pressed]}
              onPress={() => onChange(score)}>
              {score === 0
                ? <Text style={styles.zero}>0</Text>
                : <ScoreIcon filled={value !== undefined && score <= value} />}
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.selection}>
        {value === undefined ? 'Unanswered' : `Selected ${value} / ${maxScore}`}
      </Text>
    </>
  );
}

export function RatingSummary({ questions, summary, ownBallot, isHost, closed }: {
  questions: Questions;
  summary: NonNullable<RoundResults['summary']>;
  ownBallot: RoundResults['ownBallot'];
  isHost: boolean;
  closed: boolean;
}) {
  const styles = useStyles();
  const aggregateVisible = isHost || summary.average != null;
  const averages = new Map(summary.questions?.map(({ questionId, average }) => [questionId, average]));
  const ownScores = new Map(ownBallot?.scores.map(({ questionId, score }) => [questionId, score]));

  return (
    <>
      <View style={styles.overall}>
        {summary.average != null
          ? <StarScore score={summary.average} label="Overall average" average prominent testID={testIds.results.overall} />
          : <Text style={styles.summaryTitle}>{isHost ? 'No ratings yet' : 'Your rating is saved'}</Text>}
      </View>
      <Text style={styles.note}>{summary.votedCount} of {summary.invitedCount} invited friends voted</Text>
      <Card>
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
      </Card>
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
        <Text style={styles.label}>{byQuestion.get(question.id) ?? '—'}</Text>
      </View>)}
    </Card>
  );
}

const useStyles = themedStyles((colors) => ({
  question: { paddingVertical: spacing.sm, gap: spacing.xs, borderBottomWidth: 1, borderColor: colors.line },
  label: { ...typography.body, color: colors.ink, fontWeight: '700' },
  ratingRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 3 },
  ratingButton: { flexGrow: 1, flexBasis: 48, minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: 'transparent', borderRadius: 10 },
  ratingSelected: { borderColor: colors.coral, backgroundColor: colors.coralSoft },
  pressed: { opacity: 0.68 },
  zero: { ...typography.heading, color: colors.ink },
  progress: { ...typography.caption, color: colors.ink, marginBottom: spacing.sm },
  selection: { ...typography.caption, color: colors.muted },
  overall: { marginTop: spacing.md },
  summaryTitle: { ...typography.title, color: colors.ink },
  result: { gap: spacing.xs, paddingVertical: spacing.sm, borderBottomWidth: 1, borderColor: colors.line },
  flex: { flex: 1 },
  note: { ...typography.caption, color: colors.muted, marginVertical: spacing.xs },
  heading: { ...typography.heading, color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
}));
