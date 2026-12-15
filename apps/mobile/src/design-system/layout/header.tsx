import { type ReactNode } from 'react';
import { Platform, Text, View } from 'react-native';
import { useContentWidth } from '../hooks/use-content-width';
import { SectionBanner, type BannerSection } from '../icons/gallery-art';
import { themedStyles, spacing, typography } from '../tokens';

export function Header({ title, subtitle, right, banner, mainBanner }: { title: string; subtitle?: string; right?: ReactNode; banner?: BannerSection; mainBanner?: boolean }) {
  const styles = useStyles();
  const { onLayout, textWidth } = useContentWidth();
  if (banner) return <View style={styles.bannerHeader}>
    {right && <View style={styles.bannerAction}>{right}</View>}
    <SectionBanner title={title} section={banner} main={mainBanner} />
    {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
  </View>;
  const stack = Boolean(right) && textWidth < 270;
  return <View onLayout={right ? onLayout : undefined} style={[styles.header, stack && styles.stackedHeader]}>
    <View style={!stack && styles.headerText}>
      <Text accessibilityRole="header" dynamicTypeRamp="title1" style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
    {right}
  </View>;
}

const useStyles = themedStyles(colors => ({
  header: { minHeight: 48, flexDirection: 'row', gap: spacing.sm, justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  bannerHeader: { marginTop: spacing.sm, marginBottom: spacing.md },
  bannerAction: { alignSelf: 'flex-end' },
  stackedHeader: { flexDirection: 'column', alignItems: 'stretch' },
  headerText: { flex: 1, minWidth: 0 },
  title: { ...typography.title, fontSize: 32, lineHeight: 38, fontWeight: '800', letterSpacing: Platform.OS === 'android' ? 0 : -1.1, color: colors.ink },
  subtitle: { ...typography.body, color: colors.muted, marginTop: spacing.xs },
}));
