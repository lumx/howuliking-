import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { createDemoStore } from './demo-store';

export const demoMode = __DEV__ && Constants.expoConfig?.extra?.profile === 'local' && process.env.EXPO_PUBLIC_DEMO_MODE === 'true';
export const demoStore = createDemoStore(AsyncStorage);
