import type { NativeStackScreenProps } from "@react-navigation/native-stack"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { Alert } from "react-native"
import { ApiError } from "../data/api"
import { staffQueueCounts } from "../data/clock-outbox"
import { useAccess } from "../data/session"
import type { Routes } from "../navigation"
import { text } from "../shared/content"
import { Action, Busy, Copy, Feedback, Page, Panel } from "../shared/ui"

export function AccountScreen({ navigation }: NativeStackScreenProps<Routes, "Account">) {
  const { user, signOut } = useAccess()
  const staff = user.member.role === "staff"
  const queue = useQuery({
    queryKey: ["staff-handover", user.business.id, user.member.id],
    queryFn: () => staffQueueCounts(user),
    enabled: staff,
    staleTime: 0,
  })
  const [error, setError] = useState<Error>()
  const [busy, setBusy] = useState(false)
  async function logout(localOnly?: boolean) {
    setBusy(true)
    setError(undefined)
    try {
      await signOut(localOnly)
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error())
    } finally {
      setBusy(false)
    }
  }
  async function confirm(localOnly = false) {
    setBusy(true)
    const checked = staff ? await queue.refetch() : undefined
    const counts = checked?.isSuccess ? checked.data : undefined
    setBusy(false)
    const body = counts
      ? text("account.keepWork", counts)
      : text(staff ? "account.lockedSignOut" : "account.signOutBody")
    const label = text(localOnly ? "account.signOutLocal" : "account.signOut")
    Alert.alert(text("account.signOutTitle"), body, [
      { text: text("common.dismiss"), style: "cancel" },
      { text: label, style: "destructive", onPress: () => void logout(localOnly) },
    ])
  }

  return (
    <Page>
      <Copy kind="title">{text("account.title")}</Copy>
      <Panel>
        <Copy kind="section">{user.member.name}</Copy>
        <Copy>{user.business.name}</Copy>
        <Copy kind="muted">{text(`role.${user.member.role}`)}</Copy>
      </Panel>
      {staff && (
        <Panel>
          <Copy kind="section">{text("account.savedWork")}</Copy>
          {queue.isPending && <Busy />}
          {queue.data && <Copy>{text("account.workCounts", queue.data)}</Copy>}
          <Feedback
            error={queue.isError ? new ApiError("CLOCK_STORAGE", 0) : undefined}
            retry={() => void queue.refetch()}
          />
          <Action
            kind="secondary"
            label={text("account.resolveClock")}
            onPress={() => navigation.navigate("Today")}
          />
          <Action
            kind="secondary"
            label={text("account.resolveTasks")}
            onPress={() => navigation.navigate("Tasks")}
          />
        </Panel>
      )}
      <Action kind="danger" label={text("account.signOut")} disabled={busy} onPress={() => void confirm()} />
      {error && (
        <Panel>
          <Feedback error={error} />
          <Copy>{text("account.signOutLocalInfo")}</Copy>
          <Action
            kind="secondary"
            label={text("account.signOutLocal")}
            disabled={busy}
            onPress={() => void confirm(true)}
          />
        </Panel>
      )}
    </Page>
  )
}
