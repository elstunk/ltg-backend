const pages = /^\/(?:season|rules|leagues(?:\/new|\/\d+(?:\/(?:settings|finance|rules|practice|compare)|\/history(?:\/teams\/\d+)?|\/teams\/\d+)?)?|research\/[^/]+|lineup\/[^/]+|leaderboard\/[^/]+)$/;

export function isMemberPage(path) {
  return path === '/' || pages.test(path);
}

export function signInDestination(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\s\\]/.test(value)) return null;
  if (!isMemberPage(value.split(/[?#]/,1)[0])) return null;
  return value;
}
