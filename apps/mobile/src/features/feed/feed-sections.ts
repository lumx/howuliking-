import type { ActivityItem, RoundCard } from '@howuliking/api-client';
import type { DemoRoundCard } from '@/demo-data';
import type { RoundFilters } from '@/home-filters';

export type FeedRound = RoundCard | DemoRoundCard;
export type FeedItem = FeedRound | ActivityItem;
export type FeedSection = { title: string; data: FeedItem[] };

const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

export function feedSections(items: FeedItem[], showingRounds: boolean, sort: RoundFilters['sort'], month?: number): FeedSection[] {
  if (!items.length) return [];
  if (!showingRounds || (sort === 'DATE' && month !== undefined)) return [{ title: '', data: items }];
  const groups = new Map<string, FeedRound[]>();
  for (const round of items) {
    if ('kind' in round) continue;
    const label = heading(round, sort);
    const group = groups.get(label);
    if (group) group.push(round);
    else groups.set(label, [round]);
  }
  return [...groups].map(([title, data]) => ({ title, data }));
}

function heading(round: FeedRound, sort: RoundFilters['sort']) {
  if (sort === 'DATE') return monthYear.format(round.openedAt);
  if (sort === 'COMPLETION') {
    if (round.invitedCount === 0) return 'No tracked invites';
    const percent = Math.floor(100 * round.votedCount / round.invitedCount);
    if (percent >= 100) return '100%';
    const lower = Math.floor(percent / 10) * 10;
    return `${lower}–${lower + 9}%`;
  }
  if (round.average == null) return 'No ratings yet';
  if (round.average === 5) return '5.0 stars';
  const lower = Math.floor(round.average * 2) / 2;
  return `${lower.toFixed(1)}–${(lower + 0.4).toFixed(1)} stars`;
}
