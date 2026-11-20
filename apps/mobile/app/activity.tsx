import { Redirect } from 'expo-router';

export default function ActivityRedirect() {
  return <Redirect href={{ pathname: '/(tabs)', params: { view: 'todo' } }} />;
}
