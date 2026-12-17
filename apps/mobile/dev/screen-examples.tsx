import { offlineMessage } from '@/load-feedback';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { demoGroups, demoPeople, demoRoundResults, seedDemoRounds } from '@/demo-data';
import { spacing } from '@/design-system/tokens';
import { Wordmark, type BannerSection } from '@/design-system/art';
import {
  ActionRow, Button, Card, ChoiceRow, Dialog, EmptyState, ErrorState, Notice, RowGroup, ScreenHeader,
  ScreenToolbar, ScrollScreen, SearchEmpty, SearchField, SectionHeading, TextField, ToggleRow,
} from '@/design-system/ui';
import { InvitationCard } from '@/features/feed/featured-invitation';
import { FriendRow } from '@/features/friends/friend-row';
import { TemplateCard } from '@/features/templates/library/template-card';
import { RatingScoreboard, RatingSummary, RoundBallot } from '@/features/voting/round-ratings';
import scenes from './scenes.json';

export type Scene = keyof typeof scenes;
export const sceneNames = Object.keys(scenes) as Scene[];

const banners: Record<Scene, BannerSection | undefined> = {
  home: undefined, 'new-round': 'newRound', audience: 'audience', ballot: 'round', results: 'results',
  templates: 'templates', friends: 'friends', groups: 'groups', activity: 'activity', profile: 'profile',
  notifications: 'alerts', settings: 'settings', offline: 'round',
};
const examples = seedDemoRounds(Date.UTC(2026, 0, 15));
const [{ round }, , hosted] = examples;
const sampleTemplates = examples.map(({ round: { id, title, questions } }) => ({
  id, title, questions: questions.map(({ id, label }, position) => ({ id, prompt: label, position })), builtIn: false, phone: true,
}));
const { summary } = demoRoundResults(hosted);
const artwork = require('../store/artwork/review-karaoke.jpg');
const styles = StyleSheet.create({
  image: { width: '100%', height: '100%' },
  cover: { width: '100%', aspectRatio: 2, marginBottom: spacing.md },
  friend: { paddingVertical: spacing.sm },
});
type Open = (scene: Scene | null) => void;

export function ScreenExample({ scene, open }: { scene: Scene; open: Open }) {
  const back = { label: 'Back to gallery', onPress: () => open(null) };
  const banner = banners[scene];
  return <ScrollScreen accent={banner} keyboard>
    {banner ? <ScreenHeader title={scenes[scene]} banner={banner} back={back} />
      : <><ScreenToolbar back={back} /><Wordmark /></>}
    <ExampleContent scene={scene} open={open} />
  </ScrollScreen>;
}

function ExampleContent({ scene, open }: { scene: Scene; open: Open }) {
  const [query, setQuery] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState(round.title);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [reviewing, setReviewing] = useState(false);
  const [template, setTemplate] = useState(sampleTemplates[0]);
  const filtered = demoPeople.filter(person => person.displayName.toLowerCase().includes(query.trim().toLowerCase()));
  switch (scene) {
    case 'home':
      return <>
        <SectionHeading title="Ready to vote" />
        <InvitationCard item={{ label: round.title, roundHostName: round.host.displayName, roundQuestionCount: round.questions.length }}
          demo image={<Image source={artwork} style={styles.image} />} onVote={() => open('ballot')} />
        <Button label="New round" onPress={() => open('new-round')} />
        <ActionRow label={hosted.round.title} detail="View results" onPress={() => open('results')} />
      </>;
    case 'new-round':
      return <>
        <Card>
          <View style={styles.cover}><Image source={artwork} style={styles.image} /></View>
          <TextField label="Round title" value={title} onChangeText={setTitle} />
          <ActionRow label="Questions" detail={template.title} onPress={() => open('templates')} />
        </Card>
        <Button label="Choose friends" disabled={!title.trim()} onPress={() => open('audience')} />
      </>;
    case 'audience':
    case 'friends':
      return <>
        <SearchField label="Search friends" value={query} onChangeText={setQuery} />
        {!filtered.length ? <SearchEmpty message="No matching friends." onClear={() => setQuery('')} />
          : <RowGroup>{filtered.map(person => scene === 'friends'
            ? <View key={person.id} style={styles.friend}><FriendRow {...person} showHandle /></View>
            : <ChoiceRow key={person.id} label={person.displayName} detail={'@' + person.username}
                checked={selected.includes(person.id)} onPress={() => setSelected(ids => ids.includes(person.id)
                  ? ids.filter(id => id !== person.id) : [...ids, person.id])} />)}</RowGroup>}
        {scene === 'audience' && <Button label="Review round" disabled={!selected.length} onPress={() => setReviewing(true)} />}
        {reviewing && <Notice tone="info" message={`Preview only. ${selected.length} selected.`} />}
      </>;
    case 'ballot':
      return <>
        <SectionHeading title={round.title} />
        <RoundBallot questions={round.questions} scores={scores} reviewing={reviewing} disabled={false}
          onScore={(id, score) => setScores(previous => ({ ...previous, [id]: score }))} />
        <Button label={reviewing ? 'Edit ratings' : 'Review ratings'} disabled={round.questions.some(q => scores[q.id] === undefined)}
          onPress={() => setReviewing(!reviewing)} />
      </>;
    case 'results':
      return <>
        <SectionHeading title={hosted.round.title} />
        {summary && <RatingScoreboard summary={summary} isHost closed={false} />}
        <RatingSummary questions={hosted.round.questions} isHost closed={false} hostName="You" summary={summary} ownBallot={undefined} />
      </>;
    case 'templates':
      return <>
        <SectionHeading title="My templates" />
        {sampleTemplates.map(item => <TemplateCard key={item.id} item={item}
          onPreview={() => { setTemplate(item); setReviewing(true); }} onManage={() => setTemplate(item)} />)}
        {reviewing && <Dialog title={template.title} message={template.questions.map(q => q.prompt).join('\n')}
          closeLabel="Close preview" onClose={() => setReviewing(false)} />}
      </>;
    case 'groups':
      return <RowGroup>{demoGroups.map(group => <ActionRow key={group.id} label={group.name}
        detail={group.memberIds.length + ' members'} onPress={() => setReviewing(!reviewing)} />)}
        {reviewing && demoPeople.filter(p => demoGroups[0].memberIds.includes(p.id)).map(p => <View key={p.id} style={styles.friend}><FriendRow {...p} showHandle /></View>)}
      </RowGroup>;
    case 'activity':
      return <>
        <SectionHeading title="Today" />
        <RowGroup>
          <ActionRow label={round.title} detail={round.host.displayName + ' invited you to vote'} onPress={() => open('ballot')} />
          <ActionRow label={hosted.round.title} detail="New ratings" onPress={() => open('results')} />
        </RowGroup>
        <SectionHeading title="Earlier" divided />
        <EmptyState message="No earlier activity." />
      </>;
    case 'profile':
      return <Card>
        <TextField label="Display name" defaultValue="Alex" onChangeText={() => setReviewing(false)} />
        <TextField label="Username" defaultValue="alex" onChangeText={() => setReviewing(false)} />
        <Button label="Save preview" onPress={() => setReviewing(true)} />
        {reviewing && <Notice persistent tone="success" message="Saved in this preview." />}
      </Card>;
    case 'notifications':
      return <RowGroup><ToggleRow label="Round invitations" detail="When a friend invites you to vote" value={enabled} onChange={setEnabled} />
        <ToggleRow label="New ratings" detail="When someone votes in your round" value={reviewing} onChange={setReviewing} /></RowGroup>;
    case 'settings':
      return <RowGroup>{(['profile', 'notifications', 'friends', 'groups'] as const).map(key =>
        <ActionRow key={key} label={scenes[key]} onPress={() => open(key)} />)}</RowGroup>;
    case 'offline':
      return <ErrorState message={offlineMessage('this round')}
        action={{ label: 'Try again', onPress: () => open('ballot') }} />;
  }
}
