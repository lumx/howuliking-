import { expect, jest, test } from '@jest/globals';
import { userEvent } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';
import RoundInvite from '../app/r/[id]';

jest.mock('@/state', () => ({ useSession: () => ({ loading: false }) }));

function SignInFixture() {
  const { redirect } = useLocalSearchParams<{ redirect: string }>();
  return <Text>{redirect}</Text>;
}

test('the signed-out invite passes the original private route through Expo Router', async () => {
  const path = '/r/20000000-0000-4000-8000-000000000001';
  const router = await renderRouter({ 'r/[id]': RoundInvite, '(auth)/sign-in': SignInFixture }, { initialUrl: path });

  expect(screen.getByText('Round invitation')).toBeTruthy();
  await userEvent.setup().press(screen.getByRole('button', { name: 'Continue with email' }));
  expect(screen.getByText(path)).toBeTruthy();
  expect(router.getPathname()).toBe('/sign-in');
});
