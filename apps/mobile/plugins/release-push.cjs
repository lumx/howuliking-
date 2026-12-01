const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { default: plist } = require('@expo/plist');
const { withDangerousMod } = require('expo/config-plugins');

const projectId = 'how-u-liking';

function readConfig(projectRoot, filename, variable, parse) {
  if (!filename) {
    throw new Error(`Set ${variable} to the Firebase client file for this build.`);
  }
  try {
    return parse(readFileSync(resolve(projectRoot, filename), 'utf8'));
  } catch {
    throw new Error(`${variable} must point to a readable Firebase client file.`);
  }
}

module.exports = (config) => {
  config = withDangerousMod(config, ['android', (project) => {
    const { googleServicesFile, package: packageName } = project.android ?? {};
    const firebase = readConfig(project.modRequest.projectRoot, googleServicesFile, 'GOOGLE_SERVICES_ANDROID', JSON.parse);
    if (firebase?.project_info?.project_id !== projectId || !Array.isArray(firebase.client)
        || !firebase.client.some((client) => client?.client_info?.android_client_info?.package_name === packageName)) {
      throw new Error(`The Android Firebase client file must match project ${projectId} and package ${packageName}.`);
    }
    return project;
  }]);

  return withDangerousMod(config, ['ios', (project) => {
    const { bundleIdentifier, googleServicesFile } = project.ios ?? {};
    const firebase = readConfig(project.modRequest.projectRoot, googleServicesFile, 'GOOGLE_SERVICES_IOS', plist.parse);
    if (firebase?.PROJECT_ID !== projectId || firebase.BUNDLE_ID !== bundleIdentifier) {
      throw new Error(`The iOS Firebase client file must match project ${projectId} and bundle ${bundleIdentifier}.`);
    }
    if (!firebase.GOOGLE_APP_ID || !firebase.GCM_SENDER_ID || !firebase.API_KEY) {
      throw new Error('The iOS Firebase client file must include GOOGLE_APP_ID, GCM_SENDER_ID, and API_KEY.');
    }
    return project;
  }]);
};
