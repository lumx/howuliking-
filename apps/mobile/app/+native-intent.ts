import { profileReturnPath } from '../src/auth-return.ts';

export function redirectSystemPath({ path }: { path: string }) {
  const prefix = /^howuliking(?:-local|-dev)?:\/\/\/?(?=data-download\?)/.exec(path);
  if (!prefix) return path;

  // Expo Router drops fragments from custom-scheme URLs. Pass the validated
  // app-relative route so the download secret stays in the fragment.
  return profileReturnPath('/' + path.slice(prefix[0].length)) ?? '/data-download';
}
