import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import { spacing, themedStyles, typography, useColors } from '@/theme';

export const maxScore = 5;
export const starChoices = [1, 2, 3, 4, 5] as const;

export function scoreLabel(score: number) {
  return `${score} ${score === 1 ? 'star' : 'stars'}`;
}

export function ScoreIcon({ filled, size = 24 }: { filled: boolean; size?: number }) {
  const colors = useColors();
  return (
    <Ionicons accessible={false} allowFontScaling={false} name={filled ? 'star' : 'star-outline'}
      color={filled ? colors.yellow : colors.starEmpty} size={size} style={{ width: size }} />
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
  const size = prominent ? 25 : 16;
  const number = average ? averageFormat.format(score) : String(score);
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={`${label}, ${number} out of ${maxScore} stars`}
      testID={testID} style={styles.score}>
      <Text style={prominent ? styles.prominentValue : styles.value}>{number} / {maxScore}</Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.stars}>
        {starChoices.map((star) => {
          const fill = Math.min(1, Math.max(0, score - star + 1));
          if (fill === 0 || fill === 1) return <ScoreIcon key={star} filled={fill === 1} size={size} />;
          return (
            <View key={star}>
              <ScoreIcon filled={false} size={size} />
              <View style={[styles.fraction, { width: fill * size }]}>
                <ScoreIcon filled size={size} />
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
  value: { ...typography.body, color: colors.ink, fontWeight: '800', fontVariant: ['tabular-nums'] },
  prominentValue: { ...typography.title, color: colors.ink, fontVariant: ['tabular-nums'] },
}));
