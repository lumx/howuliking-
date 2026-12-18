import { averageFormat } from '@/score-format';
import type { Listing, TemplateSort } from '@howuliking/api-client';

export type CardProps = {
  sessionId: string;
  owner: string;
  picker?: string;
  onUse: (id: string) => void;
  onAuthor?: (name: string) => void;
};

export const sortLabels: Record<TemplateSort, string> = {
  match: 'Best match',
  newest: 'Newest',
  rated: 'Top rated',
  used: 'Most used',
};
export const sortDescriptions: Record<TemplateSort, string> = {
  match: 'Exact title matches come first. Available only for title searches.',
  newest: 'Shows the most recently listed templates first.',
  rated: 'Ranks rated templates by their average and number of ratings.',
  used: 'Counts published rounds using these exact questions when measurement is enabled.',
};
export const sorts = Object.keys(sortLabels) as TemplateSort[];
export const minimumRatings = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
export const filterStarSize = 12;
export type DefaultSort = Exclude<TemplateSort, 'match'>;
export const defaultDiscoverSort: DefaultSort = 'used';

export function isDefaultSort(value: string | null): value is DefaultSort {
  return value !== null && value !== 'match' && Object.hasOwn(sortLabels, value);
}

export function roundedRating(sum: number, count: number) {
  return Math.round(sum * 10 / count) / 10;
}

export function ratingSummary(subject: 'Template' | 'Portfolio', sum: number, count: number) {
  return count ? `${subject} rating ${averageFormat.format(roundedRating(sum, count))} out of 5 (${count} ${count === 1 ? 'rating' : 'ratings'})`
    : `No ${subject.toLowerCase()} ratings yet`;
}

export function publicTemplateUnavailable(status?: number) {
  return status === 400 || status === 403 || status === 404 || status === 410;
}

export type ListingChange = (row: Listing) => void;
