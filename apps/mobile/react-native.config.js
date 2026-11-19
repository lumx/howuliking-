const deployed = ['dev', 'prod'].includes(process.env.APP_PROFILE);
const platforms = {
  ...(deployed && process.env.GOOGLE_SERVICES_IOS ? {} : { ios: null }),
  ...(deployed && process.env.GOOGLE_SERVICES_ANDROID ? {} : { android: null }),
};

module.exports = {
  dependencies: {
    '@react-native-firebase/app': { platforms },
    '@react-native-firebase/messaging': { platforms },
  },
};
