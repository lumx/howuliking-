const { withAppBuildGradle } = require('expo/config-plugins');

const constraints = `dependencies {
    constraints {
        implementation("com.google.code.gson:gson:2.11.0") { because("CVE-2022-25647") }
        implementation("commons-io:commons-io:2.20.0") { because("CVE-2021-29425") }
    }
}`;

// Apply to the app's resolved graph, including transitive dependencies of Expo modules.
module.exports = (config) => withAppBuildGradle(config, (project) => {
  if (!project.modResults.contents.includes(constraints)) {
    project.modResults.contents += '\n' + constraints + '\n';
  }
  return project;
});
