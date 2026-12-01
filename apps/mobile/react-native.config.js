const deployed = ['dev', 'prod'].includes(process.env.APP_PROFILE);
const firebaseAndroidEnabled = deployed && (
  Boolean(process.env.GOOGLE_SERVICES_ANDROID)
  || process.env.MOBILE_FIREBASE_ANDROID_ENABLED === 'true'
);
const platforms = {
  ...(deployed && process.env.GOOGLE_SERVICES_IOS ? {} : { ios: null }),
  ...(firebaseAndroidEnabled ? {} : { android: null }),
};

module.exports = {
  dependencies: {
    '@react-native-firebase/app': { platforms },
    '@react-native-firebase/messaging': { platforms },
  },
};
