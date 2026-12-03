import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { DiscoveryApi, type TemplateTag } from '@howuliking/api-client';
import { createApiConfiguration, isApiSessionCurrent } from '@/api';
import { spacing, themedStyles, typography, useColors } from '@/theme';
import { Dialog } from './dialog';
import { GalleryIcon, TopicIcon } from './gallery-icon';
import { IconLabel } from './icon-label';
import { Button, Divider, Notice, useSelectionColors } from './ui';

const maxTags = 3;

export function templateTagLabel(id: string) {
  const words = id.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function TemplateTags({ ids, labels }: { ids?: readonly string[]; labels?: ReadonlyMap<string, string> }) {
  const styles = useStyles();
  const colors = useColors();
  if (!ids?.length) return null;
  return <View style={styles.badges}>
    {ids.map(id => <IconLabel key={id} label={labels?.get(id) ?? templateTagLabel(id)}
      icon={<TopicIcon id={id} size={14} color={colors.muted} />} iconSize={14} lineHeight={typography.caption.lineHeight}
      style={styles.badge} labelStyle={styles.badgeLabel} compact />)}
  </View>;
}

export function TagPicker({ value, onChange, sessionId, inline = false, disabled = false }: {
  value: string[];
  onChange: (update: (ids: string[]) => string[]) => void;
  sessionId: string;
  inline?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ sessionId: string; tags: TemplateTag[] }>();
  const [failure, setFailure] = useState<{ sessionId: string; retry: number }>();
  const [retry, setRetry] = useState(0);
  const styles = useStyles();
  const colors = useColors();
  const selection = useSelectionColors();
  useEffect(() => {
    if (!open && !inline) return;
    const request = new AbortController();
    new DiscoveryApi(createApiConfiguration({ sessionId })).templateTags({ signal: request.signal })
      .then(tags => {
        if (request.signal.aborted || !isApiSessionCurrent(sessionId)) return;
        setResult({ sessionId, tags });
        setFailure(undefined);
      })
      .catch(() => {
        if (!request.signal.aborted && isApiSessionCurrent(sessionId)) setFailure({ sessionId, retry });
      });
    return () => request.abort();
  }, [open, inline, sessionId, retry]);

  const catalog = result?.sessionId === sessionId ? result.tags : undefined;
  const error = failure?.sessionId === sessionId && failure.retry === retry;
  const labels = new Map<string, string>();
  const groups = new Map<string, TemplateTag[]>();
  for (const tag of catalog ?? []) {
    labels.set(tag.id, tag.label);
    const group = groups.get(tag.groupName);
    if (group) group.push(tag);
    else groups.set(tag.groupName, [tag]);
  }
  const otherTags = value.filter(id => !labels.has(id));
  const count = `${value.length} of ${maxTags} selected`;

  function choice(id: string, label: string) {
    const checked = value.includes(id);
    const unavailable = disabled || (!checked && value.length >= maxTags);
    const active = checked && !unavailable;
    const iconColor = active ? selection.ink : unavailable ? colors.muted : colors.ink;
    const activeStyle = { backgroundColor: selection.fill, borderColor: selection.ink };
    const labelInk = { color: iconColor };
    const icon = checked ? <GalleryIcon name="checkmark" size={18} color={iconColor} /> : <TopicIcon id={id} size={18} color={iconColor} />;
    return <Pressable key={id} accessibilityRole="checkbox" accessibilityLabel={label}
      accessibilityState={{ checked, disabled: unavailable }} disabled={unavailable}
      onPress={() => onChange(current => {
        if (current.includes(id)) return current.filter(tag => tag !== id);
        return current.length < maxTags ? [...current, id] : current;
      })}
      style={({ pressed }) => [styles.choice, active && activeStyle,
        unavailable && styles.disabled, pressed && styles.pressed]}>
      <IconLabel label={label} icon={icon} iconSize={18} lineHeight={typography.caption.lineHeight}
        labelStyle={[styles.choiceLabel, labelInk]} compact />
    </Pressable>;
  }

  const choices = <View style={[styles.groups, inline && styles.inline]}>
    {inline && <Divider />}
    {inline && <View style={styles.status}>
      <Text accessibilityRole="header" style={styles.groupLabel}>Filter by tag</Text>
      <Text accessibilityLiveRegion="polite" style={styles.count}>{count}</Text>
    </View>}
    {error ? <Notice message="Couldn’t load available tags." action={{ label: 'Retry', onPress: () => setRetry(n => n + 1) }} />
      : !catalog ? <ActivityIndicator accessibilityLabel="Loading tags" color={colors.action} />
      : !catalog.length ? <Text style={styles.count}>No tags available.</Text> : null}
    {otherTags.length > 0 && <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.groupLabel}>{catalog ? 'Previously added' : 'Selected tags'}</Text>
      <View style={styles.choices}>{otherTags.map(id => choice(id, templateTagLabel(id)))}</View>
    </View>}
    {[...groups].map(([groupName, tags], index) => <View key={groupName} style={styles.group}>
      {(index > 0 || otherTags.length > 0) && <Divider />}
      <Text accessibilityRole="header" style={styles.groupLabel}>{groupName}</Text>
      <View style={styles.choices}>{tags.map(tag => choice(tag.id, tag.label))}</View>
    </View>)}
  </View>;

  if (inline) return choices;
  return <>
    <Button label={value.length ? 'Edit tags' : 'Choose tags'} variant="secondary" disabled={disabled}
      onPress={() => { setFailure(undefined); setOpen(true); }} />
    <TemplateTags ids={value} labels={labels} />
    {open && <Dialog title="Choose tags" message={count} closeLabel="Done" fixedHeader onClose={() => setOpen(false)}>
      {choices}
    </Dialog>}
  </>;
}

const useStyles = themedStyles(colors => ({
  groups: { gap: spacing.md, paddingBottom: spacing.sm },
  inline: { paddingTop: spacing.md },
  status: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.sm },
  group: { gap: spacing.xs },
  groupLabel: { ...typography.item, color: colors.ink },
  count: { ...typography.caption, color: colors.muted },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  choice: { minHeight: 48, maxWidth: '100%', justifyContent: 'center',
    paddingHorizontal: 10, paddingVertical: spacing.xs, borderWidth: 1, borderColor: colors.line,
    borderRadius: 16, backgroundColor: colors.paper },
  choiceLabel: { ...typography.caption, fontWeight: '600' },
  disabled: { backgroundColor: colors.canvas },
  pressed: { opacity: 0.72 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  badge: { maxWidth: '100%',
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: 8, backgroundColor: colors.inset },
  badgeLabel: { ...typography.caption, color: colors.muted },
}));
