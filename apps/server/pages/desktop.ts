/** The Mac app's versions. Raise `latest` with each release, and `minimum` only when an older app isn't safe to use. */
// The app offers no download button while `download` is empty.
export const MAC_APP = { latest: "0.1.0", minimum: "0.1.0", download: "" };

const parts = (v: string) => v.split(".").map(Number);

/** Whether an app is too old to sign in. One that doesn't say, or says nonsense, is from before apps said: 0.1.0. */
export function tooOld(version: unknown) {
  const mine = parts(typeof version === "string" && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version) ? version : "0.1.0"), least = parts(MAC_APP.minimum);
  const at = least.findIndex((n, i) => n !== mine[i]);
  return at >= 0 && mine[at] < least[at];
}

export const TOO_OLD = "This version of the app is too old to sign in. Update it, then try again.";
