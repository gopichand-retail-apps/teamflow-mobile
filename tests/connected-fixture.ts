import { randomBytes, randomUUID } from "node:crypto"
import type { TestContext } from "node:test"
import { createVerifier, federationSettings } from "../server/federation.ts"
import { inTransaction } from "../server/db.ts"
import { issueBootstrap } from "../server/identity.ts"
import { migrate } from "../server/migrate.ts"
import {
  addLocation,
  apiFixture,
  client,
  databaseFixture,
  enroll,
  expectFailure,
  firstBusiness,
} from "./fixture.ts"
import { issuerFixture, type providers } from "./issuer-fixture.ts"

export type Provider = (typeof providers)[number]
export const linkCode = () => randomBytes(32).toString("base64url")

/**
 * One TeamFlow API in connected mode beside a local issuer. Passwords stay on in this default (hybrid, local) mode
 * so the first business can be set up. Pass `passwords: false` for the connected release shape.
 */
export async function connectedFixture(t: TestContext, options: { passwords: boolean } = { passwords: true }) {
  const issuer = await issuerFixture(t)
  const db = await databaseFixture()
  const verifier = createVerifier(
    federationSettings({ TEAMFLOW_FEDERATION_ISSUER: issuer.issuer }, { loopbackHttp: true }),
  )
  const api = await apiFixture(db.openApp(), false, { verifier, passwords: options.passwords })
  t.after(async () => {
    await api.close()
    await db.owner.end()
    await db.close()
  })

  /** A person signed in at the issuer. The token carries role, email and group claims a careless server might trust. */
  const person = (subject: string, provider: Provider = "google", claims: Record<string, unknown> = {}) =>
    client(
      api.origin,
      issuer.token(subject, {
        email: `${subject}@owner.example`,
        app_metadata: { provider, providers: [provider], role: "admin" },
        user_metadata: { role: "admin", groups: ["owners"] },
        ...claims,
      }),
    )

  async function passwordBusiness() {
    const { admin, input, open } = await firstBusiness(db.owner, api.origin)
    const me = await admin.me()
    const front = me.locations[0]
    if (!front) throw new Error("The fixture business has no location.")
    const back = { id: await addLocation(admin, "Back Room"), name: "Back Room" }
    return { admin, input, open, me, front, back }
  }

  /** Member created by password enrollment, then handed to the connected path with an operator-issued code. */
  async function linkedMember(
    business: Awaited<ReturnType<typeof passwordBusiness>>,
    handle: string,
    role: "staff" | "supervisor",
    provider: Provider = "google",
  ) {
    const enrolled = await enroll(business.admin, api.origin, handle, role, business.front.id)
    const id = (await enrolled.member.me()).member.id
    const code = linkCode()
    const subject = randomUUID()
    const issued = await business.admin.send(`/v1/admin/memberships/${id}/link-codes`, { code })
    if (issued.status !== 200) throw new Error(JSON.stringify(issued.body))
    const who = person(subject, provider)
    const linked = await who.send("/v1/auth/link", { code })
    if (linked.status !== 200) throw new Error(JSON.stringify(linked.body))
    return { id, subject, code, person: who, password: enrolled.member }
  }

  async function federatedBusiness(subject: string) {
    await migrate(db.owner)
    const code = await inTransaction(db.owner, issueBootstrap)
    const admin = person(subject, "google")
    const input = {
      code,
      business: "connected-north",
      businessName: "Connected North",
      name: "Connected Owner",
      handle: "owner",
      location: { name: "Front Counter", zone: "America/Chicago" },
    }
    return { admin, input, code }
  }

  return { issuer, db, api, person, passwordBusiness, linkedMember, federatedBusiness, expectFailure }
}
