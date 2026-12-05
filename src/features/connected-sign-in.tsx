import { useState } from "react"
import { View } from "react-native"
import type { ConnectedFlow } from "../data/connected-flow"
import { workspaceNoticeKey } from "../data/environment"
import { federatedBootstrapInput, linkInput, success } from "../domain/contracts"
import { text } from "../shared/content"
import { Action, Busy, Copy, Feedback, Field, Page, Panel, styles } from "../shared/ui"

const initial = {
  code: "",
  business: "",
  businessName: "",
  location: "",
  zone: "America/Chicago",
  name: "",
  handle: "",
}

/**
 * Sign-in for a connected build. The person proves who they are with the provider they use. There is no password,
 * no sign-up and no list of businesses: access exists only where the operator has set it up.
 */
export function ConnectedSignIn({ flow }: { flow: ConnectedFlow }) {
  return (
    <Page>
      <View style={styles.stack}>
        {workspaceNoticeKey ? <Copy kind="muted">{text(workspaceNoticeKey)}</Copy> : null}
        <Copy kind="title">{text(flow.pending ? "auth.linkHeading" : "auth.welcome")}</Copy>
      </View>
      {flow.pending ? <Provisioning flow={flow} /> : <Providers flow={flow} />}
    </Page>
  )
}

function Providers({ flow }: { flow: ConnectedFlow }) {
  return (
    <Panel>
      <Copy>{text("auth.connectedHelp")}</Copy>
      {flow.cancelled && <Copy kind="muted">{text("auth.cancelled")}</Copy>}
      <Feedback error={flow.error} />
      {flow.waiting ? (
        <>
          <Busy />
          <Copy>{text("auth.waiting")}</Copy>
          <Action kind="secondary" label={text("auth.cancelSignIn")} onPress={() => void flow.cancel()} />
        </>
      ) : (
        flow.providers.map((provider) => (
          <Action
            key={provider}
            label={text("auth.continueWith", { provider: text(`auth.provider.${provider}`) })}
            onPress={() => void flow.begin(provider)}
          />
        ))
      )}
    </Panel>
  )
}

/** A verified account TeamFlow does not know yet. A link code or, for the first administrator, a setup code connects it. */
function Provisioning({ flow }: { flow: ConnectedFlow }) {
  const [setup, setSetup] = useState(false)
  const [fields, setFields] = useState(initial)
  const [invalid, setInvalid] = useState<string[]>([])
  const [error, setError] = useState<Error>()
  const [working, setWorking] = useState(false)
  const field = (key: keyof typeof initial) => ({
    value: fields[key],
    invalid: invalid.includes(key),
    onChangeText: (value: string) => setFields((current) => ({ ...current, [key]: value })),
  })

  function choose(value: boolean) {
    setSetup(value)
    setFields(initial)
    setInvalid([])
    setError(undefined)
  }

  async function submit() {
    const { code, business, businessName, location, zone, name, handle } = fields
    const parsed = setup
      ? federatedBootstrapInput.safeParse({
          code,
          business,
          businessName,
          name,
          handle,
          location: { name: location, zone },
        })
      : linkInput.safeParse({ code })
    if (!parsed.success) {
      setInvalid(
        parsed.error.issues.map(({ path }) =>
          String(path[0] === "location" && path[1] === "zone" ? "zone" : path[0]),
        ),
      )
      return
    }
    setInvalid([])
    setError(undefined)
    setWorking(true)
    try {
      await flow.complete(setup ? "/v1/auth/bootstrap" : "/v1/auth/link", success, parsed.data)
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error())
    } finally {
      setWorking(false)
    }
  }

  return (
    <>
      <Panel>
        <Copy>{text(setup ? "auth.setupHelp" : "auth.linkHelp")}</Copy>
        <Field label={text(setup ? "auth.businessSetupCode" : "auth.linkCode")} {...field("code")} />
        {setup && (
          <>
            <Field label={text("auth.businessName")} autoCapitalize="words" {...field("businessName")} />
            <Field label={text("auth.business")} textContentType="organizationName" {...field("business")} />
            <Field label={text("auth.location")} autoCapitalize="words" {...field("location")} />
            <Field label={text("auth.zone")} {...field("zone")} />
            <Copy kind="muted">{text("auth.zoneHint")}</Copy>
            <Field label={text("auth.name")} autoCapitalize="words" {...field("name")} />
            <Field label={text("auth.handle")} textContentType="username" {...field("handle")} />
          </>
        )}
        <Feedback error={error} />
        <Action
          disabled={working}
          onPress={() => void submit()}
          label={text(working ? "common.working" : setup ? "auth.actionSetup" : "auth.linkAction")}
        />
      </Panel>
      <Action
        kind="secondary"
        disabled={working}
        label={text(setup ? "auth.linkHeading" : "auth.setup")}
        onPress={() => choose(!setup)}
      />
      <Action kind="secondary" disabled={working} label={text("auth.otherAccount")} onPress={flow.abandon} />
    </>
  )
}
