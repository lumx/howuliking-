import { type PropsWithChildren, useContext } from 'react';
import { I18nManager, Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FeedbackScope } from '../feedback/feedback';
import { sectionFill, type BannerSection } from '../icons/gallery-art';
import { themedStyles, useColors, spacing } from '../tokens';
import { ScreenAccent, ScreenInModal } from './screen-context';

const screenEdges = ['top', 'left', 'right', 'bottom'] as const;

const tabEdges = ['top', 'left', 'right'] as const;

export type ScreenProps = PropsWithChildren<{
  style?: StyleProp<ViewStyle>;
  tab?: boolean;
  bottomActions?: boolean;
  accent?: BannerSection | 'home';
  mainAccent?: boolean;
  accessibilityViewIsModal?: boolean;
}>;

export function Screen({ children, style, tab, bottomActions, accent, mainAccent, accessibilityViewIsModal }: ScreenProps) {
  const styles = useStyles();
  const colors = useColors();
  const inheritedAccent = useContext(ScreenAccent);
  const inModal = useContext(ScreenInModal);
  const { top, bottom, left, right } = useSafeAreaInsets();
  const [start, end] = I18nManager.isRTL ? [right, left] : [left, right];
  const fill = accent === 'home' ? colors.goldSurface : accent ? sectionFill(accent, mainAccent) : inheritedAccent;
  const content = <View style={[styles.screenContent, bottomActions && styles.bottomActions, style]}>
    <FeedbackScope>{children}</FeedbackScope>
  </View>;

  // Use the navigator's measured insets in the first layout of every route. Native modals have their own window.
  return <ScreenAccent.Provider value={fill}>
    {inModal ? <SafeAreaView edges={tab ? tabEdges : screenEdges} accessibilityViewIsModal={accessibilityViewIsModal} style={styles.modalScreen}>
      {content}
    </SafeAreaView> : <View accessibilityViewIsModal={accessibilityViewIsModal}
      style={[styles.screen, { paddingTop: top, paddingBottom: tab ? 0 : bottom, paddingStart: start, paddingEnd: end }]}>
      {content}
    </View>}
  </ScreenAccent.Provider>;
}

const useStyles = themedStyles(colors => ({
  // Android route surfaces already paint the canvas. A native modal owns a separate window.
  screen: { flex: 1, backgroundColor: Platform.OS === 'android' ? undefined : colors.canvas },
  modalScreen: { flex: 1, backgroundColor: colors.canvas },
  screenContent: { flex: 1, minWidth: 0, paddingHorizontal: spacing.md },
  bottomActions: { paddingBottom: spacing.sm },
}));
