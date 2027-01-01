// Sign-in on a self-hosted server: real accounts, several owners, each with their own data.
// Every method shows only when it's configured; email and password always work. The hosted version uses its account service instead.
// Listed by name: what these files share with each other, such as adding an account without its checks, stays between them.
export { isLocal, landing, methods, needsSetup, ownerForIdentity, setupOpen } from "./signin-shared.ts";
export { hashPassword, passwordSignIn, passwordSignUp, setUp } from "./passwords.ts";
export { redeemMagicLink, sendMagicLink } from "./email-links.ts";
export { finishOAuth, startOAuth } from "./providers.ts";
export { cloudflareLink, cloudflareSignIn, verifyJwt } from "./signed-tokens.ts";
export { addPasskey, passkeyOptions, passkeySignIn, passkeySignInOptions } from "./passkeys.ts";
export { again, confirmEmail, removeMethod, setPassword, signInMethods } from "./sign-in-methods.ts";
