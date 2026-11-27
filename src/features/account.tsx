import { useState } from "react"
import { Alert } from "react-native"
import { useAccess } from "../data/session"
import { text } from "../shared/content"
import { Action, Copy, Feedback, Page, Panel } from "../shared/ui"

export function AccountScreen() {
  const { user, signOut } = useAccess()
  const [error, setError] = useState<Error>()
  const [busy, setBusy] = useState(false)
  async function logout(localOnly?: boolean) {
    setBusy(true)
    try {
      await signOut(localOnly)
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error())
    } finally {
      setBusy(false)
    }
  }
  return (
    <Page>
      <Copy kind="title">{text("account.title")}</Copy>
      <Panel>
        <Copy kind="section">{user.member.name}</Copy>
        <Copy>{user.business.name}</Copy>
        <Copy kind="muted">{text(`role.${user.member.role}`)}</Copy>
      </Panel>
      <Action
        kind="danger"
        label={text("account.signOut")}
        disabled={busy}
        onPress={() =>
          Alert.alert(
            text("account.signOutTitle"),
            text(user.member.role === "staff" ? "account.clockDiscard" : "account.signOutBody"),
            [
              { text: text("common.dismiss"), style: "cancel" },
              { text: text("account.signOut"), style: "destructive", onPress: () => void logout() },
            ],
          )
        }
      />
      {error && (
        <Panel>
          <Feedback error={error} />
          <Copy>{text("account.signOutLocalInfo")}</Copy>
          <Action
            kind="secondary"
            label={text("account.signOutLocal")}
            disabled={busy}
            onPress={() => void logout(true)}
          />
        </Panel>
      )}
    </Page>
  )
}
