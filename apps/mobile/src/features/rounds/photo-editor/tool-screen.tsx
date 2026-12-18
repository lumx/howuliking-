import { useRef, type ComponentRef, type PropsWithChildren, type ReactNode, type RefObject } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScrollView, Text, type TextInput, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { ActionFooter, Button, ButtonRow, KeyboardLayout, Screen, ScreenModal } from '@/design-system/ui';
import { spacing } from '@/design-system/tokens';
import { useStyles } from './styles';

export function PhotoToolScreen({ title, undo, children, interacting, disabled, onCancel, onDone, onShow, caption, onViewport, compact }: PropsWithChildren<{
  compact?: boolean; onViewport: (height: number) => void;
  caption?: RefObject<ComponentRef<typeof TextInput> | null>;
  title: string; undo: ReactNode; interacting: boolean; disabled?: boolean; onCancel: () => void; onDone: () => void; onShow?: () => void;
}>) {
  const styles = useStyles();
  const { top } = useSafeAreaInsets();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const viewport = useRef(0);

  function revealCaption(height: number) {
    viewport.current = height;
    onViewport(height);
    const input = caption?.current;
    if (!input?.isFocused() || !content.current) return;
    input.measureLayout(content.current, (_x, y, _width, fieldHeight) => {
      if (viewport.current !== height || !input.isFocused()) return;
      const offset = y + fieldHeight + spacing.md - height;
      if (offset > 0) scroll.current?.scrollTo({ y: offset, animated: true });
    });
  }

  return <ScreenModal onShow={onShow} onRequestClose={onCancel}>
    <GestureHandlerRootView style={styles.fill}>
      <Screen accent="newRound" mainAccent accessibilityViewIsModal>
        <KeyboardLayout keyboardVerticalOffset={top}>
          <ScrollView ref={scroll} scrollEnabled={!interacting} keyboardShouldPersistTaps="handled"
            onLayout={event => revealCaption(event.nativeEvent.layout.height)}>
            <View ref={content} collapsable={false} style={styles.toolContent}>
              {!compact && <View style={styles.toolHeading}>
                <Text accessibilityRole="header" style={styles.toolTitle}>{title}</Text>
                {undo}
              </View>}
              {children}
            </View>
          </ScrollView>
          <ActionFooter pinned>
            <ButtonRow minButtonWidth={88}>
              <Button label="Cancel" variant="ghost" disabled={interacting} onPress={onCancel} />
              <Button label="Done" disabled={disabled || interacting} onPress={onDone} />
            </ButtonRow>
          </ActionFooter>
        </KeyboardLayout>
      </Screen>
    </GestureHandlerRootView>
  </ScreenModal>;
}
