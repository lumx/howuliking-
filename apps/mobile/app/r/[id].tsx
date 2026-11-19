import { Redirect, useLocalSearchParams } from 'expo-router';

export default function RoundUniversalLink() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={{ pathname: '/round/[id]', params: { id } }} />;
}
