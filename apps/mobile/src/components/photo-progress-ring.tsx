import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

const radius = 16;
const circumference = 2 * Math.PI * radius;

export function PhotoProgressRing({ label, percent }: { label: string; percent?: number }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label}
      accessibilityValue={percent === undefined ? undefined : { min: 0, max: 100, now: percent }}
      pointerEvents="none" style={styles.disc}>
      {percent === undefined ? <ActivityIndicator accessible={false} color="#FFF" />
        : <Svg width={40} height={40} viewBox="0 0 40 40" accessible={false} importantForAccessibility="no-hide-descendants">
          <Circle cx={20} cy={20} r={radius} fill="none" stroke="#FFFFFF59" strokeWidth={3} />
          {percent > 0 && <Circle cx={20} cy={20} r={radius} fill="none" stroke="#FFF" strokeWidth={3}
            strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - percent / 100)}
            rotation={-90} originX={20} originY={20} />}
        </Svg>}
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { width: 52, height: 52, borderRadius: 26, backgroundColor: '#17171CE0', alignItems: 'center', justifyContent: 'center' },
});
