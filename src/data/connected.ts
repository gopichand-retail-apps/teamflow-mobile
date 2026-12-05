import { parseConnectedSignIn } from "../domain/federation"
import { createConnectedAuth } from "./connected-auth"

// Metro inlines only literal EXPO_PUBLIC_ reads, so each input is named here. Local development has none of them.
const config = parseConnectedSignIn({
  issuer: process.env.EXPO_PUBLIC_TEAMFLOW_ISSUER_URL,
  key: process.env.EXPO_PUBLIC_TEAMFLOW_ISSUER_KEY,
  providers: process.env.EXPO_PUBLIC_TEAMFLOW_AUTH_PROVIDERS,
  callback: process.env.EXPO_PUBLIC_TEAMFLOW_AUTH_CALLBACK,
})

/** Present only in a connected build. A connected build offers issuer sign-in and no password or sign-up forms. */
export const connectedAuth = config ? createConnectedAuth(config) : undefined
