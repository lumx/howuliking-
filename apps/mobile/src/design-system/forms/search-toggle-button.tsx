import { IconButton } from '../primitives/icon-button';

export function SearchToggleButton({ label, open, onPress }: { label: string; open: boolean; onPress: () => void }) {
  return <IconButton label={open ? 'Close search' : label} icon={open ? 'close' : 'search-outline'} expanded={open} onPress={onPress} />;
}
