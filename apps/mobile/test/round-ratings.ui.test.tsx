import { expect, test } from '@jest/globals';
import { render, screen, userEvent } from '@testing-library/react-native';
import { useState } from 'react';
import { RatingScoreboard, RoundBallot } from '@/features/voting/round-ratings';

test('a voter can select zero and see it separately from an unanswered question on review', async () => {
  const questions = [{ id: 'flavor', label: 'Flavor' }, { id: 'crust', label: 'Crust' }];

  function Ballot({ reviewing }: { reviewing: boolean }) {
    const [scores, setScores] = useState<Record<string, number>>({});
    return <RoundBallot questions={questions} scores={scores} reviewing={reviewing} disabled={false}
      onScore={(id, score) => setScores(previous => ({ ...previous, [id]: score }))} />;
  }

  const user = userEvent.setup();
  const view = await render(<Ballot reviewing={false} />);
  expect(screen.getAllByText('Unanswered')).toHaveLength(2);
  await user.press(screen.getByRole('radio', { name: '0 out of 5 for Flavor' }));
  expect(screen.getAllByText('Unanswered')).toHaveLength(1);
  expect(screen.getByText('0 / 5')).toBeTruthy();
  await user.press(screen.getByRole('radio', { name: '4 out of 5 for Flavor' }));
  expect(screen.getByText('4 / 5')).toBeTruthy();
  expect(screen.queryByText('0 / 5')).toBeNull();
  await user.press(screen.getByRole('radio', { name: '0 out of 5 for Flavor' }));
  await view.rerender(<Ballot reviewing />);
  expect(screen.getByLabelText('Your rating for Flavor, 0 out of 5 stars')).toBeTruthy();
  expect(screen.getAllByText('Unanswered')).toHaveLength(1);
});

test.each([
  { isHost: false, votedCount: 0, expected: 'Updating count…' },
  { isHost: false, votedCount: 1, expected: '1 of 1 voted' },
  { isHost: true, votedCount: 0, expected: '0 of 1 voted' },
])('host=$isHost sees $expected at $votedCount counted votes', async ({ isHost, votedCount, expected }) => {
  await render(<RatingScoreboard isHost={isHost} closed={false}
    summary={{ invitedCount: 1, votedCount, average: null, questions: [] }} />);

  expect(screen.getByText(expected)).toBeTruthy();
  if (!isHost) expect(screen.getByText('Your ballot · Saved')).toBeTruthy();
  if (!isHost && votedCount === 0) expect(screen.queryByText('0 of 1 voted')).toBeNull();
});
