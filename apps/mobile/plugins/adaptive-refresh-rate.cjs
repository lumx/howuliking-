const { AndroidConfig, withAndroidStyles } = require('expo/config-plugins');

module.exports = (config) => withAndroidStyles(config, (project) => {
  const styles = project.modResults;
  styles.resources.$ ??= {};
  styles.resources.$['xmlns:tools'] ??= 'http://schemas.android.com/tools';

  // Let Android raise the frame rate for motion and lower it as the UI settles.
  project.modResults = AndroidConfig.Styles.assignStylesValue(styles, {
    add: true,
    parent: AndroidConfig.Styles.getAppThemeGroup(),
    name: 'android:windowIsFrameRatePowerSavingsBalanced',
    value: 'true',
    targetApi: '35',
  });
  return project;
});
