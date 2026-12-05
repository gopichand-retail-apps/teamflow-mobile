import { useState } from "react"
import { View } from "react-native"
import { useCommand } from "../data/commands"
import type { ConnectedFlow } from "../data/connected-flow"
import { workspaceNoticeKey } from "../data/environment"
import { bootstrapInput, enrollInput, sessionResult, signInInput } from "../domain/contracts"
import { text } from "../shared/content"
import { Action, Copy, Feedback, Field, Page, Panel, styles } from "../shared/ui"
import { ConnectedSignIn } from "./connected-sign-in"

type Mode = "sign-in" | "bootstrap" | "enroll"
const initial = {
  business: "",
  businessName: "",
  name: "",
  handle: "",
  password: "",
  code: "",
  location: "",
  zone: "America/Chicago",
}

/** A connected build signs in through the issuer only. Everything else here is the password build. */
export function AuthScreen({
  onSignIn,
  connected,
}: {
  onSignIn: (token: string) => Promise<void>
  connected?: ConnectedFlow
}) {
  return connected ? <ConnectedSignIn flow={connected} /> : <PasswordAuth onSignIn={onSignIn} />
}

function PasswordAuth({ onSignIn }: { onSignIn: (token: string) => Promise<void> }) {
  const [mode, setMode] = useState<Mode>("sign-in")
  const [fields, setFields] = useState(initial)
  const [invalid, setInvalid] = useState<string[]>([])
  const [storageError, setStorageError] = useState<Error>()
  const [storing, setStoring] = useState(false)
  const command = useCommand()
  const field = (key: keyof typeof initial) => ({
    value: fields[key],
    invalid: invalid.includes(key) || command.error?.fields?.includes(key),
    onChangeText: (value: string) => setFields((current) => ({ ...current, [key]: value })),
  })
  const heading = text(mode === "sign-in" ? "auth.welcome" : mode === "bootstrap" ? "auth.setup" : "auth.enroll")

  function switchMode(value: Mode) {
    setMode(value)
    setFields(initial)
    setInvalid([])
    setStorageError(undefined)
    command.clearError()
  }

  async function submit() {
    const { business, businessName, name, handle, password, code, location, zone } = fields
    const parsed =
      mode === "sign-in"
        ? signInInput.safeParse({ business, handle, password })
        : mode === "enroll"
          ? enrollInput.safeParse({ name, handle, password, code })
          : bootstrapInput.safeParse({
              business,
              businessName,
              name,
              handle,
              password,
              code,
              location: { name: location, zone },
            })
    if (!parsed.success) {
      setInvalid(
        parsed.error.issues.map(({ path }) =>
          String(path[0] === "location" && path[1] === "zone" ? "zone" : path[0]),
        ),
      )
      return
    }
    setInvalid([])
    setStorageError(undefined)
    const reply = await command.run(`/v1/auth/${mode}`, sessionResult, parsed.data)
    if (!reply) return
    setStoring(true)
    try {
      await onSignIn(reply.token)
    } catch (error) {
      setStorageError(error instanceof Error ? error : new Error())
    } finally {
      setStoring(false)
    }
  }

  const working = command.working || storing
  return (
    <Page>
      <View style={styles.stack}>
        {workspaceNoticeKey ? <Copy kind="muted">{text(workspaceNoticeKey)}</Copy> : null}
        <Copy kind="title">{heading}</Copy>
      </View>
      <Panel>
        {mode !== "sign-in" && (
          <Field
            label={text(
              mode === "bootstrap"
                ? workspaceNoticeKey === "app.local"
                  ? "auth.setupCode"
                  : "auth.businessSetupCode"
                : "auth.code",
            )}
            {...field("code")}
          />
        )}
        {mode === "bootstrap" && (
          <Field label={text("auth.businessName")} autoCapitalize="words" {...field("businessName")} />
        )}
        {mode !== "enroll" && (
          <Field label={text("auth.business")} textContentType="organizationName" {...field("business")} />
        )}
        {mode === "bootstrap" && (
          <>
            <Field label={text("auth.location")} autoCapitalize="words" {...field("location")} />
            <Field label={text("auth.zone")} {...field("zone")} />
            <Copy kind="muted">{text("auth.zoneHint")}</Copy>
          </>
        )}
        {mode !== "sign-in" && <Field label={text("auth.name")} autoCapitalize="words" {...field("name")} />}
        <Field label={text("auth.handle")} textContentType="username" {...field("handle")} />
        <Field
          label={text("auth.password")}
          secureTextEntry
          textContentType={mode === "sign-in" ? "password" : "newPassword"}
          {...field("password")}
        />
        {mode !== "sign-in" && <Copy kind="muted">{text("auth.rules")}</Copy>}
        <Feedback error={command.error ?? storageError} />
        <Action
          disabled={working}
          onPress={() => void submit()}
          label={text(
            working
              ? "common.working"
              : mode === "bootstrap"
                ? "auth.actionSetup"
                : mode === "enroll"
                  ? "auth.actionEnroll"
                  : "auth.actionIn",
          )}
        />
      </Panel>
      {mode !== "sign-in" && (
        <Action
          kind="secondary"
          disabled={working}
          label={text("auth.actionIn")}
          onPress={() => switchMode("sign-in")}
        />
      )}
      {mode === "sign-in" && (
        <>
          <Action
            kind="secondary"
            disabled={working}
            label={text("auth.enroll")}
            onPress={() => switchMode("enroll")}
          />
          <Action
            kind="secondary"
            disabled={working}
            label={text("auth.setup")}
            onPress={() => switchMode("bootstrap")}
          />
        </>
      )}
    </Page>
  )
}
