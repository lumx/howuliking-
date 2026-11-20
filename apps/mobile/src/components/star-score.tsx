import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import { spacing, themedStyles, typography, useColors } from '@/theme';

export const maxScore = 5;
export const starChoices = [1, 2, 3, 4, 5] as const;

export function scoreLabel(score: number) {
  return `${score} ${score === 1 ? 'star' : 'stars'}`;
}

export function ScoreIcon({ filled, size = 24, neutral = false }: { filled: boolean; size?: number; neutral?: boolean }) {
  const colors = useColors();
  return (
    <Ionicons accessible={false} allowFontScaling={false} name={filled ? 'star' : 'star-outline'}
      color={filled ? (neutral ? colors.ink : colors.yellow) : colors.starEmpty} size={size} style={{ width: size }} />
  );
}

const averageFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function StarScore({ score, label, average = false, prominent = false, testID }: {
  score: number;
  label: string;
  average?: boolean;
  prominent?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const size = prominent ? 20 : 16;
  const number = average ? averageFormat.format(score) : String(score);
  const overallColor = score >= 4 ? colors.scoreHigh : score < 2.5 ? colors.scoreLow : colors.ink;
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={`${label}, ${number} out of ${maxScore} stars`}
      testID={testID} style={styles.score}>
      {prominent
        ? <Text style={styles.scale}><Text style={[styles.prominentValue, { color: overallColor }]}>{number}</Text> / {maxScore}</Text>
        : <Text style={styles.value}>{number} / {maxScore}</Text>}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.stars}>
        {starChoices.map((star) => {
          const fill = Math.min(1, Math.max(0, score - star + 1));
          if (fill === 0 || fill === 1) return <ScoreIcon key={star} filled={fill === 1} size={size} neutral />;
          return (
            <View key={star}>
              <ScoreIcon filled={false} size={size} neutral />
              <View style={[styles.fraction, { width: fill * size }]}>
                <ScoreIcon filled size={size} neutral />
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) => ({
  score: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing.xs, rowGap: 2 },
  stars: { flexDirection: 'row', gap: 2 },
  fraction: { position: 'absolute', start: 0, top: 0, bottom: 0, overflow: 'hidden', alignItems: 'flex-start' },
  value: { ...typography.body, color: colors.ink, fontWeight: '600', fontVariant: ['tabular-nums'] },
  scale: { fontSize: typography.caption.fontSize, color: colors.muted },
  prominentValue: { fontSize: 48, fontWeight: '700', fontVariant: ['tabular-nums'] },
}));
