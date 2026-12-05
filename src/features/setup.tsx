import { useQuery } from "@tanstack/react-query"
import { randomUUID } from "expo-crypto"
import { useRef, useState } from "react"
import { Alert, Text, View } from "react-native"
import { api } from "../data/api"
import { useCommand } from "../data/commands"
import { connectedAuth } from "../data/connected"
import { workspaceNoticeKey } from "../data/environment"
import { useAccess } from "../data/session"
import {
  expiryResult,
  idResult,
  identityEnrollInput,
  locationInput,
  type RosterMember,
  rosterResult,
  success,
} from "../domain/contracts"
import type { Routes } from "../navigation"
import { text } from "../shared/content"
import { Action, Busy, Columns, Copy, Feedback, Field, Page, Panel, styles, useTheme } from "../shared/ui"
import type { NativeStackScreenProps } from "@react-navigation/native-stack"

export function SetupScreen({ navigation }: NativeStackScreenProps<Routes, "Setup">) {
  const { user, token, refresh } = useAccess()
  const [name, setName] = useState("")
  const [zone, setZone] = useState("America/Chicago")
  const [locationId, setLocationId] = useState(user.locations[0]?.id ?? "")
  const [role, setRole] = useState<"staff" | "supervisor">("staff")
  const [member, setMember] = useState<RosterMember>()
  const [invalid, setInvalid] = useState<string[]>([])
  const [issue, setIssue] = useState<Error>()
  const [notice, setNotice] = useState(false)
  const [invitation, setInvitation] = useState<{ code: string; expiresAt: string }>()
  const [person, setPerson] = useState({ subject: "", name: "", handle: "" })
  const intent = useRef<{ code: string; selection: string } | undefined>(undefined)
  // A connected build has no enrollment codes or passwords. Access is added by the provider's user ID.
  const connected = Boolean(connectedAuth)
  const command = useCommand(token)
  const palette = useTheme()
  const roster = useQuery({
    queryKey: ["roster"],
    queryFn: ({ signal }) => api("/v1/roster", rosterResult, { token, signal }),
  })
  const displayedMembers = [...new Map(roster.data?.map((account) => [account.id, account])).values()]

  async function sync() {
    setIssue(undefined)
    try {
      await Promise.all([refresh(), roster.refetch()])
    } catch (error) {
      setIssue(error instanceof Error ? error : new Error())
    }
  }

  async function add() {
    const input = locationInput.safeParse({ name, zone })
    setInvalid(input.success ? [] : input.error.issues.map(({ path }) => String(path[0])))
    if (!input.success) return
    const result = await command.run("/v1/admin/locations", idResult, input.data)
    if (!result) return
    setName("")
    setLocationId(result.id)
    setNotice(true)
    await sync()
  }

  async function issueCode() {
    const selection = `${locationId}:${role}`
    const code = intent.current?.selection === selection ? intent.current.code : randomUUID()
    intent.current = { code, selection }
    setInvitation(undefined)
    const result = await command.run("/v1/admin/enrollment-codes", expiryResult, { code, locationId, role })
    if (!result) return
    setInvitation({ code, expiresAt: result.expiresAt })
    intent.current = undefined
  }

  async function addPerson() {
    const input = identityEnrollInput.safeParse({
      subject: person.subject.trim(),
      handle: person.handle,
      name: person.name,
      role,
      locationId,
    })
    setInvalid(
      input.success
        ? []
        : input.error.issues.map(({ path }) => (path[0] === "locationId" ? "locationId" : String(path[0]))),
    )
    if (!input.success) return
    const result = await command.run("/v1/admin/identities", idResult, input.data)
    if (!result) return
    setPerson({ subject: "", name: "", handle: "" })
    setNotice(true)
    await sync()
  }

  async function issueLinkCode() {
    if (!member) return
    const selection = `link:${member.id}`
    const code = intent.current?.selection === selection ? intent.current.code : randomUUID()
    intent.current = { code, selection }
    setInvitation(undefined)
    const result = await command.run(`/v1/admin/memberships/${member.id}/link-codes`, expiryResult, { code })
    if (!result) return
    setInvitation({ code, expiresAt: result.expiresAt })
    intent.current = undefined
  }

  async function updateMembership(revoke: boolean) {
    if (!member) return
    const result = await command.run(
      `/v1/admin/memberships/${member.id}/${revoke ? "revoke" : "locations"}`,
      success,
      revoke ? {} : { locationId },
    )
    if (result) {
      setNotice(true)
      setMember(undefined)
      await sync()
    }
  }

  function confirmRevoke() {
    Alert.alert(text("setup.revokeTitle"), text("setup.revokeBody"), [
      { text: text("common.dismiss"), style: "cancel" },
      { text: text("setup.revoke"), style: "destructive", onPress: () => void updateMembership(true) },
    ])
  }

  const invitationView = invitation && (
    <>
      <Copy>{text(connected ? "setup.linkCodeReady" : "setup.codeReady")}</Copy>
      <Text selectable style={{ color: palette.ink, fontSize: 16 }}>
        {invitation.code}
      </Text>
      <Copy kind="muted">
        {text("setup.codeExpiry", { time: new Date(invitation.expiresAt).toLocaleTimeString() })}
      </Copy>
      <Action kind="secondary" label={text("common.dismiss")} onPress={() => setInvitation(undefined)} />
    </>
  )

  return (
    <Page>
      {workspaceNoticeKey ? <Copy kind="muted">{text(workspaceNoticeKey)}</Copy> : null}
      <Copy kind="title">{text("setup.title")}</Copy>
      <Copy>{user.business.name}</Copy>
      <View style={styles.wrap}>
        <Action kind="secondary" label={text("period.title")} onPress={() => navigation.navigate("Timesheets")} />
        <Action kind="secondary" label={text("nav.account")} onPress={() => navigation.navigate("Account")} />
        <Action kind="secondary" label={text("common.refresh")} onPress={() => void sync()} />
      </View>
      <Feedback error={command.error ?? issue ?? roster.error} />
      {notice && <Copy kind="success">{text("common.saved")}</Copy>}
      <Columns
        left={
          <>
            <Panel>
              <Copy kind="section">{text("setup.newLocation")}</Copy>
              <Field
                label={text("setup.locationName")}
                autoCapitalize="words"
                value={name}
                invalid={invalid.includes("name")}
                onChangeText={setName}
              />
              <Field
                label={text("auth.zone")}
                value={zone}
                invalid={invalid.includes("zone")}
                onChangeText={setZone}
              />
              <Action label={text("setup.add")} disabled={command.working} onPress={() => void add()} />
            </Panel>
            <Panel>
              <Copy kind="section">{text("shift.place")}</Copy>
              {user.locations.map((location) => (
                <Action
                  key={location.id}
                  label={location.name}
                  kind="secondary"
                  selected={locationId === location.id}
                  onPress={() => setLocationId(location.id)}
                />
              ))}
            </Panel>
          </>
        }
        right={
          <>
            <Panel>
              <Copy kind="section">{text(connected ? "setup.addPerson" : "setup.invite")}</Copy>
              {connected && (
                <>
                  <Copy>{text("setup.addPersonHelp")}</Copy>
                  <Field
                    label={text("setup.subject")}
                    value={person.subject}
                    invalid={invalid.includes("subject")}
                    onChangeText={(subject) => setPerson((current) => ({ ...current, subject }))}
                  />
                  <Field
                    label={text("auth.name")}
                    autoCapitalize="words"
                    value={person.name}
                    invalid={invalid.includes("name")}
                    onChangeText={(name) => setPerson((current) => ({ ...current, name }))}
                  />
                  <Field
                    label={text("auth.handle")}
                    value={person.handle}
                    invalid={invalid.includes("handle")}
                    onChangeText={(handle) => setPerson((current) => ({ ...current, handle }))}
                  />
                </>
              )}
              <Copy>{text("setup.inviteRole")}</Copy>
              <View style={styles.wrap}>
                {(["staff", "supervisor"] as const).map((value) => (
                  <Action
                    key={value}
                    kind="secondary"
                    selected={value === role}
                    label={text(`role.${value}`)}
                    onPress={() => setRole(value)}
                  />
                ))}
              </View>
              <Action
                label={text(connected ? "setup.addPersonAction" : "setup.createCode")}
                disabled={!locationId || command.working}
                onPress={() => void (connected ? addPerson() : issueCode())}
              />
              {invitation && !connected && invitationView}
            </Panel>
            <Panel>
              <Copy kind="section">{text("setup.roster")}</Copy>
              {roster.isLoading && <Busy />}
              {roster.isSuccess && !displayedMembers.length && <Copy>{text("setup.noMembers")}</Copy>}
              {displayedMembers.map((account) => (
                <View style={styles.stack} key={account.id}>
                  <Action
                    kind="secondary"
                    selected={account.id === member?.id}
                    label={account.name}
                    disabled={account.revoked}
                    onPress={() => setMember(account)}
                  />
                  <Copy kind="muted">
                    {text("common.pair", {
                      first: text(`role.${account.role}`),
                      second: text(account.revoked ? "setup.revoked" : "setup.active"),
                    })}
                  </Copy>
                </View>
              ))}
              {member && (
                <>
                  <Action
                    kind="secondary"
                    disabled={command.working || !locationId}
                    label={text("setup.grant")}
                    onPress={() => void updateMembership(false)}
                  />
                  {connected && (
                    <Action
                      kind="secondary"
                      disabled={command.working}
                      label={text("setup.linkCodeAction")}
                      onPress={() => void issueLinkCode()}
                    />
                  )}
                  <Action
                    kind="danger"
                    disabled={command.working}
                    label={text("setup.revoke")}
                    onPress={confirmRevoke}
                  />
                  {invitation && connected && invitationView}
                </>
              )}
            </Panel>
          </>
        }
      />
    </Page>
  )
}
