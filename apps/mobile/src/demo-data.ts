import type { ActivityItem, Ballot, BallotDetails, Round, RoundCard, RoundResults, Score } from '@howuliking/api-client';
import type { Group, Person, Question, Template } from './api';
import { defaultRoundFilters, defaultVotingFilters, type HomeFilters } from './home-filters.ts';
import { defaultVotingDurationMinutes, deadlineIssue } from './features/rounds/round-deadline.ts';

export const demoPeople = [
  { id: 'p-1', username: 'maria', displayName: 'Maria', initials: 'M' },
  { id: 'p-2', username: 'alex', displayName: 'Alex', initials: 'A' },
  { id: 'p-3', username: 'sam', displayName: 'Sam', initials: 'S' },
  { id: 'p-4', username: 'priya', displayName: 'Priya', initials: 'P' },
  { id: 'p-5', username: 'noor', displayName: 'Noor', initials: 'N' },
  { id: 'p-6', username: 'leo', displayName: 'Leo', initials: 'L' },
] satisfies Person[];

export const demoGroups: Omit<Group, 'members'>[] = [
  { id: 'g-1', name: 'Karaoke crew', memberIds: ['p-1', 'p-2'] },
];

const karaokeQuestions: Question[] = [
  { id: 'q-song', prompt: 'Song choice', position: 0 },
  { id: 'q-energy', prompt: 'Sing-along value', position: 1 },
  { id: 'q-commitment', prompt: 'Would sing again', position: 2 },
];

export const demoTemplates: Template[] = [
  { id: 't-1', title: 'Karaoke night', questions: karaokeQuestions },
  { id: 't-2', title: 'Pizza night', questions: [
    { id: 'q-1', prompt: 'Flavor', position: 0 }, { id: 'q-2', prompt: 'Would order again', position: 1 },
  ] },
  { id: 't-3', title: 'Coffee tasting', questions: [
    { id: 'q-aroma', prompt: 'Aroma', position: 0 },
    { id: 'q-flavor', prompt: 'Flavor', position: 1 },
    { id: 'q-order', prompt: 'Would order again', position: 2 },
  ] },
  { id: 't-4', title: 'Board game night', questions: [
    { id: 'q-rules', prompt: 'Ease of learning', position: 0 }, { id: 'q-replay', prompt: 'Would play again', position: 1 },
  ] },
  { id: 't-5', title: 'Weekend plans', questions: [
    { id: 'q-fun', prompt: 'How fun does it sound?', position: 0 },
  ] },
];

type DemoRound = Omit<Round, 'closesAt'> & { closesAt: Date | null };
export type DemoRoundCard = Omit<RoundCard, 'closesAt'> & { closesAt: Date | null };
export type DemoRoundEntry = {
  round: DemoRound;
  invitedCount: number;
  ballots: Ballot[];
  ownBallot?: BallotDetails;
  publishKey?: string;
  recipientIds?: string[];
};

const demoHost = { id: 'me', username: 'demo', displayName: 'You' };
export const demoFixtureAssetId = 'd0000000-0000-4000-8000-000000000001';

export function createDemoPublishedRound({
  id, publishKey, host, title, questions, friendIds, closesAt, votingDurationMinutes,
}: {
  id: string;
  publishKey: string;
  host: Person;
  title: string;
  questions: readonly Question[];
  friendIds: readonly string[];
  closesAt?: string;
  votingDurationMinutes?: number;
}, now = Date.now()): DemoRoundEntry {
  const recipientIds = [...new Set(friendIds)];
  if (!recipientIds.length || recipientIds.some(id => !demoPeople.some(person => person.id === id))) {
    throw new Error('Choose at least one demo friend.');
  }
  const deadlineError = deadlineIssue(closesAt, now);
  if (deadlineError) throw new Error(deadlineError);
  const deadline = closesAt ? new Date(closesAt)
    : new Date(now + (votingDurationMinutes ?? defaultVotingDurationMinutes) * 60_000);
  return {
    publishKey, recipientIds, invitedCount: recipientIds.length, ballots: [],
    round: {
      id, title: title.trim(), host: { id: host.id, displayName: host.displayName, username: host.username },
      assetId: id, status: 'OPEN', role: 'HOST',
      voted: false, declined: false, hidden: false, openedAt: new Date(now), closesAt: deadline,
      questions: questions.map(({ id, prompt }) => ({ id, label: prompt.trim() })),
    },
  };
}

export function currentDemoRound(entry: DemoRoundEntry, now: number): DemoRoundEntry {
  const { round } = entry;
  if (round.status !== 'OPEN' || !round.closesAt || round.closesAt.getTime() > now) return entry;
  return { ...entry, round: { ...round, status: 'CLOSED' } };
}

export function seedDemoRounds(now = Date.now()): DemoRoundEntry[] {
  function makeRound(number: number, title: string, host: Round['host'], daysAgo: number, questions: Question[], status: Round['status'] = 'OPEN'): DemoRound {
    return {
      id: `d0000000-0000-4000-9000-00000000000${number}`,
      title, host, assetId: demoFixtureAssetId, status,
      role: host.id === demoHost.id ? 'HOST' : 'VOTER', voted: false, declined: false, hidden: false,
      openedAt: new Date(now - daysAgo * 86_400_000), closesAt: null,
      questions: questions.map(({ id, prompt }) => ({ id, label: prompt })),
    };
  }

  function makeBallot(round: DemoRound, voter: Round['host'], scores: number[]): Ballot {
    return {
      voter,
      scores: round.questions.map(({ id }, index) => ({ questionId: id, score: scores[index] })),
      submittedAt: new Date(round.openedAt.getTime() + 3_600_000),
    };
  }

  const [maria, alex, sam, priya, noor, leo] = demoPeople;
  const warmup = makeRound(1, 'Karaoke warm-up', priya, 1, karaokeQuestions);
  const encore = makeRound(2, 'Pick the encore', noor, 2, karaokeQuestions.slice(1));
  const duet = makeRound(3, 'Friday night duet', demoHost, 3, karaokeQuestions);
  const rehearsal = makeRound(4, 'Open mic rehearsal', demoHost, 4, [{ id: 'q-sound', prompt: 'Sound quality', position: 0 }]);
  const throwback = makeRound(5, 'Throwback playlist', alex, 5, karaokeQuestions, 'CLOSED');
  const singalong = makeRound(6, 'Sunday sing-along', sam, 6, karaokeQuestions, 'CLOSED');
  const { scores, submittedAt } = makeBallot(singalong, demoHost, [0, 4, 5]);
  return [
    { round: warmup, invitedCount: 3, ballots: [makeBallot(warmup, alex, [3, 5, 4]), makeBallot(warmup, maria, [4, 4, 5])] },
    { round: encore, invitedCount: 4, ballots: [makeBallot(encore, leo, [4, 5])] },
    { round: duet, invitedCount: 4, ballots: [makeBallot(duet, maria, [4, 5, 4]), makeBallot(duet, sam, [5, 4, 5])] },
    { round: rehearsal, invitedCount: 3, ballots: [] },
    { round: throwback, invitedCount: 3, ballots: [makeBallot(throwback, leo, [3, 5, 5])] },
    { round: { ...singalong, voted: true }, invitedCount: 2, ballots: [], ownBallot: { scores, submittedAt } },
  ];
}

function mean(values: number[]) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) * 10 / values.length) / 10 : null;
}

export function demoRoundResults({ round, invitedCount, ballots, ownBallot }: DemoRoundEntry): RoundResults {
  const allBallots = ownBallot ? [...ballots, ownBallot] : ballots;
  const showAverages = round.role === 'HOST' || (round.voted && allBallots.length >= 3);
  const scores = showAverages ? allBallots.flatMap(ballot => ballot.scores) : [];
  return {
    role: round.role, status: round.status, ownBallotDetails: ownBallot,
    ballots: round.role === 'HOST' ? ballots : undefined,
    summary: {
      invitedCount, votedCount: allBallots.length, average: mean(scores.map(score => score.score)),
      questions: showAverages ? round.questions.map(({ id }) => ({
        questionId: id, average: mean(scores.filter(score => score.questionId === id).map(score => score.score)),
      })) : [],
    },
  };
}

export function submitDemoBallot(entry: DemoRoundEntry, scores: Score[]): DemoRoundEntry {
  const { round } = currentDemoRound(entry, Date.now());
  if (round.role !== 'VOTER' || round.status !== 'OPEN' || round.voted || round.declined) return entry;
  const byQuestion = new Map(scores.map(score => [score.questionId, score]));
  const orderedScores = round.questions.map(({ id }) => byQuestion.get(id));
  if (scores.length !== orderedScores.length || !orderedScores.every(score => score !== undefined)
    || !orderedScores.every(({ score }) => Number.isInteger(score) && score >= 0 && score <= 5)) return entry;
  return { ...entry, round: { ...round, voted: true }, ownBallot: { scores: orderedScores, submittedAt: new Date() } };
}

export function demoFeedItems(rounds: DemoRoundEntry[], view: 'rounds' | 'active' | 'submitted' | 'notifications',
  q: string, filters?: HomeFilters,
): (DemoRoundCard | ActivityItem)[] {
  const search = q.toLowerCase();
  if (view !== 'rounds') {
    const voting = filters?.view === 'active' ? filters : defaultVotingFilters;
    return rounds.filter(({ round }) => round.role === 'VOTER' && !round.declined
      && (view !== 'active' || (!round.voted && (voting.status === 'ALL' || round.status === voting.status)))
      && [round.title, round.host.displayName, 'Round invite'].some(value => value.toLowerCase().includes(search)))
      .map(({ round, ownBallot }): ActivityItem => ({
        id: `demo-invite-${round.id}`, entityId: round.id, kind: 'ROUND_INVITE', label: round.title,
        createdAt: round.openedAt, pending: round.status === 'OPEN' && !round.voted, submittedAt: ownBallot?.submittedAt,
        roundHostName: round.host.displayName, roundQuestionCount: round.questions.length,
        roundAssetId: round.assetId, roundClosesAt: round.closesAt ?? undefined,
      })).filter(item => view !== 'submitted' || item.submittedAt)
      .sort((a, b) => {
        const newest = b.createdAt.getTime() - a.createdAt.getTime();
        if (view === 'submitted') return (b.submittedAt ?? b.createdAt).getTime() - (a.submittedAt ?? a.createdAt).getTime();
        if (view !== 'active' || voting.sort === 'NEWEST') return newest;
        if (voting.sort === 'OLDEST') return -newest;
        return Number(b.pending) - Number(a.pending)
          || (a.roundClosesAt?.getTime() ?? Infinity) - (b.roundClosesAt?.getTime() ?? Infinity) || newest;
      });
  }
  const { includeHidden, sort, status, year, month } = filters?.view === 'rounds' ? filters : defaultRoundFilters;
  const rank = (round: DemoRoundCard) => sort === 'COMPLETION'
    ? round.invitedCount ? round.votedCount / round.invitedCount : -1
    : round.average ?? -1;
  return rounds.filter(({ round }) => round.role === 'HOST' && (includeHidden || !round.hidden)
    && round.title.toLowerCase().includes(search)
    && (status === 'ALL' || round.status === status)
    && (year === undefined || round.openedAt.getFullYear() === year)
    && (month === undefined || round.openedAt.getMonth() === month))
    .map((entry): DemoRoundCard => {
      const { id, title, assetId, status, openedAt, closesAt, hidden } = entry.round;
      const { average, invitedCount, votedCount } = demoRoundResults(entry).summary;
      return { id, title, assetId, status, openedAt, closesAt, hidden, average, invitedCount, votedCount };
    }).sort((a, b) => (sort === 'DATE' ? 0 : rank(b) - rank(a)) || b.openedAt.getTime() - a.openedAt.getTime());
}
