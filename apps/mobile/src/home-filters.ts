import type { RoundSort, RoundStatusFilter, VotingSort } from '@howuliking/api-client';

export const feedViews = { active: 'To vote', rounds: 'My rounds' } as const;
export type HomeView = keyof typeof feedViews;

export type RoundFilters = { view: 'rounds'; status: RoundStatusFilter; sort: RoundSort; includeHidden: boolean; year?: number; month?: number };
export type VotingFilters = { view: 'active'; status: RoundStatusFilter; sort: VotingSort };
export type HomeFilters = RoundFilters | VotingFilters;

export const defaultRoundFilters: RoundFilters = { view: 'rounds', status: 'ALL', sort: 'DATE', includeHidden: false };
export const defaultVotingFilters: VotingFilters = { view: 'active', status: 'OPEN', sort: 'NEWEST' };
export const defaultHomeFilters = { active: defaultVotingFilters, rounds: defaultRoundFilters };

export const roundSortOptions: Record<RoundSort, string> = { DATE: 'Newest first', COMPLETION: 'Highest participation', AVERAGE: 'Highest average' };
export const votingSortOptions: Record<VotingSort, string> = { NEWEST: 'Newest first', OLDEST: 'Oldest first', DEADLINE: 'Earliest deadline' };
export const statusOptions: Record<RoundStatusFilter, string> = { OPEN: 'Open', CLOSED: 'Closed', ALL: 'All' };

const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

export function homeFilterSummary(filters: HomeFilters) {
  const defaults = defaultHomeFilters[filters.view];
  const status = filters.status === defaults.status ? undefined
    : filters.status === 'ALL' ? 'Open and closed' : `${statusOptions[filters.status]} only`;
  if (filters.view === 'active') {
    return [status, filters.sort !== 'NEWEST' ? votingSortOptions[filters.sort] : undefined].filter(Boolean).join(' · ');
  }
  const { sort, includeHidden, year, month } = filters;
  const period = year === undefined ? undefined
    : month === undefined ? String(year) : monthYear.format(new Date(year, month, 1));
  return [status, sort !== 'DATE' ? roundSortOptions[sort] : undefined, period, includeHidden ? 'Includes hidden' : undefined]
    .filter(Boolean).join(' · ');
}
