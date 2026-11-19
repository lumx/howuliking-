import { Redirect, useLocalSearchParams } from 'expo-router';

export default function FriendUniversalLink() {
  const { token } = useLocalSearchParams<{ token: string }>();
  return <Redirect href={{ pathname: '/friend/[token]', params: { token } }} />;
}
