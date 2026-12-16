import { ProfileAvatar } from '@/features/profile/profile-avatar';
import { TemplateCover } from '@/features/templates/template-art';
import scenes from './scenes.json';
import { sceneNames, ScreenExample, type Scene } from './screen-examples';
import { useGalleryScene } from './use-gallery-scene';
import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  ActionFooter, ActionRow, AvatarRow, Button, ButtonRow, Card, ChoiceRow, Dialog, DialogPrompt, Divider,
  ErrorState, FilterChip, FilterChipGroup, FormSection, GalleryIcon, Header, IconButton, IconLabel,
  Input, Notice, OptionsButton, RowGroup, ScreenHeader, ScreenModal, ScrollScreen, SearchEmpty,
  SearchField, SearchToggleButton, SectionHeading, Segments, StarPicker, StepList, TextField,
  ToggleRow, VerificationCodeField,
} from '@/design-system/ui';
import { spacing, themedStyles, typography, useColors } from '@/design-system/tokens';

export default function ComponentGallery() {
  const { scene, open, request } = useGalleryScene();
  const styles = useStyles();
  return <View style={styles.canvas}>
    {scene ? <ScreenExample key={request ?? scene} scene={scene} open={open} /> : <Controls key={request} open={open} />}
  </View>;
}

function Controls({ open }: { open: (scene: Scene) => void }) {
  const styles = useStyles();
  const colors = useColors();
  const [segment, setSegment] = useState<'First' | 'Second'>('First');
  const [toggle, setToggle] = useState(true);
  const [selected, setSelected] = useState<'none' | 'one' | 'two'>('one');
  const [saved, setSaved] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [chip, setChip] = useState<'all' | 'mine'>('all');
  const [preview, setPreview] = useState(false);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(true);
  const [code, setCode] = useState('');
  const [dialogVisible, setDialogVisible] = useState(false);

  return (
    <ScrollScreen keyboard>
      <Header title="Component gallery" subtitle="Try each control here. Changes stay in this preview." />

      <SectionHeading title="Buttons" />
      <Card>
        <ButtonRow>
          <Button label="Primary" onPress={() => setSaved(true)} />
          <Button label="Secondary" variant="secondary" onPress={() => setSaved(false)} />
        </ButtonRow>
        <ButtonRow>
          <Button label="Ghost" variant="ghost" onPress={() => setDialogVisible(true)} />
          <Button label="Danger" variant="danger" onPress={() => setSaved(false)} />
        </ButtonRow>
        <ButtonRow>
          <Button label="Disabled" disabled onPress={() => {}} />
          <Button label="Busy" busy onPress={() => {}} />
        </ButtonRow>
        <Text style={saved ? styles.success : styles.muted}>{saved ? 'Saved state' : 'No saved state'}</Text>
        <View style={styles.iconButtons}>
          <OptionsButton label="More options" onPress={() => setDialogVisible(true)} />
          <IconButton label="Selected action" icon="checkmark" selected onPress={() => setSaved(true)} />
          <IconButton label="Disabled action" icon="close" disabled onPress={() => {}} />
        </View>
      </Card>

      <SectionHeading title="Forms" divided />
      <FormSection divided={false}>
        <TextField label="Name" hint="Shown on your profile" placeholder="Your name" />
        <TextField label="Description" multiline placeholder="A short introduction" />
        <TextField label="Invalid field" error="Enter at least one character" defaultValue="" />
        <Input accessibilityLabel="Standalone input" placeholder="Standalone input" />
        <SearchToggleButton label="Search" open={searchOpen} onPress={() => setSearchOpen(!searchOpen)} />
        {searchOpen && <SearchField label="Search templates" value={query} onChangeText={setQuery}
          filter={{ label: 'Filter', onPress: () => setDialogVisible(true), active: true, summary: 'Newest' }} />}
        {searchOpen && Boolean(query) && <SearchEmpty message="No results" onClear={() => setQuery('')} />}
        <VerificationCodeField placeholder="000000" value={code} onChangeText={setCode} />
      </FormSection>

      <SectionHeading title="Selection" divided />
      <Card>
        <Segments
          options={[{ key: 'First', label: 'First' }, { key: 'Second', label: 'Second' }] as const}
          value={segment}
          onChange={setSegment}
        />
        <View style={styles.spacer} />
        <RowGroup>
          <ChoiceRow label="No selection" checked={selected === 'none'} onPress={() => setSelected('none')} />
          <ChoiceRow label="Selected option" detail="With supporting detail" checked={selected === 'one'} onPress={() => setSelected('one')} />
          <ChoiceRow label="Disabled option" checked={selected === 'two'} disabled onPress={() => setSelected('two')} />
        </RowGroup>
        <ToggleRow label="Notifications" detail="Receive activity updates" value={toggle} onChange={setToggle} />
      </Card>

      <SectionHeading title="Chips and rating" divided />
      <Card>
        <FilterChipGroup label="Visibility" inline={null}>
          <FilterChip label="All rounds" checked={chip === 'all'} onPress={() => setChip('all')} />
          <FilterChip label="My rounds" checked={chip === 'mine'} onPress={() => setChip('mine')} />
          <FilterChip label="Disabled" checked={false} disabled onPress={() => {}} />
        </FilterChipGroup>
        <View style={styles.spacer} />
        <Text style={styles.caption}>{rating === null ? 'Unanswered' : `Rated ${rating} out of 5`}</Text>
        <StarPicker label="Rate this template" value={rating} disabled={false} allowZero onChange={setRating} />
        <Button label="Clear rating" variant="ghost" disabled={rating === null} onPress={() => setRating(null)} />
        <Text style={styles.caption}>Submitted rating</Text>
        <StarPicker label="Submitted rating" value={3} disabled allowZero onChange={() => {}} />
      </Card>

      <SectionHeading title="Progress and icons" divided />
      <Card>
        <StepList
          steps={[{ id: 'photo', label: 'Choose a photo', detail: 'Add a cover image' }, { id: 'questions', label: 'Add questions' }, { id: 'send', label: 'Send round' }]}
          current="questions"
          currentLabel="Add questions"
          progress
          percent={60}
          description="The same progress component is used while preparing a round."
        />
        <View style={styles.iconRow}>
          <GalleryIcon name="heart" size={24} color={colors.ink} fill={colors.rose} />
          <IconLabel label="Icon label" detail="With secondary copy" icon={<GalleryIcon name="information-outline" size={20} color={colors.action} />} iconSize={20} lineHeight={typography.body.lineHeight} />
        </View>
      </Card>

      <SectionHeading title="People" divided />
      <Card>
        <AvatarRow leading={<ProfileAvatar size={38} label="Mira" />} title="Mira" detail="@mira" />
        <Divider />
        <AvatarRow leading={<ProfileAvatar size={38} label="Sam" />} title="Sam" />
      </Card>
      <SectionHeading title="Template covers" divided />
      <TemplateCover template={{}} title="A weekend away" count={3} />
      <SectionHeading title="Feedback" divided />
      <Card>
        <Notice tone="info" message="This is an information notice." />
        <Notice tone="success" persistent message="Changes saved." />
        <Notice tone="error" persistent message="Changes could not be saved." />
        <ErrorState message="An example error state" action={{ label: 'Retry', onPress: () => setSaved(false) }} />
        <TextField label="Field feedback" error="This field needs attention" defaultValue="" />
        <Button label="Open dialog" variant="secondary" onPress={() => setDialogVisible(true)} />
      </Card>

      <SectionHeading title="Screen examples" divided />
      <RowGroup>{sceneNames.map(scene =>
        <ActionRow key={scene} label={scenes[scene]} onPress={() => open(scene)} />)}</RowGroup>

      <ActionFooter>
        <ActionRow label="Preview screen header" icon="image-outline" onPress={() => setPreview(true)} />
      </ActionFooter>
      <Divider />
      <Text style={styles.caption}>Colours, spacing and type come from the app theme.</Text>

      {dialogVisible && <Dialog title="Example dialog" message="Dialogs share the same form and feedback primitives." onClose={() => setDialogVisible(false)}>
        <DialogPrompt label="Dialog field" submitLabel="Save" maxLength={60} onSubmit={() => { setSaved(true); setDialogVisible(false); }} />
      </Dialog>}
      {preview && <ScreenModal visible onRequestClose={() => setPreview(false)}>
        <ScrollScreen accent="templates">
          <ScreenHeader title="Templates" banner="templates" back={{ onPress: () => setPreview(false) }} />
          <Button label="Close preview" onPress={() => setPreview(false)} />
        </ScrollScreen>
      </ScreenModal>}
    </ScrollScreen>
  );
}

const useStyles = themedStyles(colors => ({
  canvas: { flex: 1, backgroundColor: colors.canvas },
  iconButtons: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  iconRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', marginTop: spacing.md },
  spacer: { height: spacing.md },
  success: { ...typography.body, color: colors.scoreHigh, marginBottom: spacing.sm },
  muted: { ...typography.body, color: colors.muted, marginBottom: spacing.sm },
  caption: { ...typography.caption, color: colors.muted, marginTop: spacing.sm },
}));
