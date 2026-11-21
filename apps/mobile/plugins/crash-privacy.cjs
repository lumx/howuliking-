const { AndroidConfig, IOSConfig, withAndroidManifest, withGradleProperties, withInfoPlist, withXcodeProject } = require('expo/config-plugins');

module.exports = (config, { dsn, environment }) => {
  config = withAndroidManifest(config, (manifest) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest.modResults);
    const metadata = { 'app.howuliking.crash_dsn': dsn, 'app.howuliking.crash_environment': dsn && environment };
    for (const [name, value] of Object.entries(metadata)) {
      AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(application, name);
      if (value) AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, name, value);
    }
    return manifest;
  });

  config = withInfoPlist(config, (plist) => {
    delete plist.modResults.HowULikingCrashDsn;
    delete plist.modResults.HowULikingCrashEnvironment;
    if (dsn) {
      plist.modResults.HowULikingCrashDsn = dsn;
      plist.modResults.HowULikingCrashEnvironment = environment;
    }
    return plist;
  });

  config = withXcodeProject(config, (project) => {
    const xcode = project.modResults;
    const upload = xcode.pbxItemByComment('Upload Debug Symbols to Sentry', 'PBXShellScriptBuildPhase');
    if (!upload) {
      if (dsn) throw new Error('Sentry must configure the iOS symbol upload phase.');
      return project;
    }
    // Order upload after Xcode generates the dSYM for this binary, including incremental builds.
    const dsym = '"$(DWARF_DSYM_FOLDER_PATH)/$(DWARF_DSYM_FILE_NAME)"';
    upload.inputPaths = (upload.inputPaths ?? []).filter((path) => path !== dsym);
    if (dsn) {
      upload.inputPaths.push(dsym);
      const debug = IOSConfig.Target.getXCBuildConfigurationFromPbxproj(xcode, { buildConfiguration: 'Debug' });
      debug.buildSettings.DEBUG_INFORMATION_FORMAT = '"dwarf-with-dsym"';
    }
    return project;
  });

  if (!dsn) return config;
  return withGradleProperties(config, (properties) => {
    const jvm = properties.modResults.find((entry) => entry.type === 'property' && entry.key === 'org.gradle.jvmargs');
    // Expo's default heap and metaspace ran out during R8 with Sentry enabled.
    if (jvm?.value === '-Xmx2048m -XX:MaxMetaspaceSize=512m') {
      jvm.value = '-Xmx4096m -XX:MaxMetaspaceSize=1024m';
    }
    return properties;
  });
};
