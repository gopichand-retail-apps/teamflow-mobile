import { DarkTheme, DefaultTheme, NavigationContainer } from "@react-navigation/native"
import { createNativeStackNavigator } from "@react-navigation/native-stack"
import { Component, type ReactNode } from "react"
import { Alert, StatusBar, useColorScheme } from "react-native"
import { SafeAreaProvider } from "react-native-safe-area-context"
import { connectedAuth } from "./data/connected"
import { useConnectedFlow } from "./data/connected-flow"
import { useSession, WorkspaceSession } from "./data/session"
import { AccountScreen } from "./features/account"
import { AuthScreen } from "./features/auth"
import { ClockReviewScreen } from "./features/clock/review"
import { ScheduleScreen, TodayScreen } from "./features/schedule"
import { SetupScreen } from "./features/setup"
import { ShiftScreen } from "./features/shift"
import { ShiftEditor } from "./features/shift-editor"
import { TaskDelivery } from "./features/tasks/data"
import { TaskScreen } from "./features/tasks/detail"
import { TaskEditor } from "./features/tasks/editor"
import { TasksScreen } from "./features/tasks/list"
import { TimesheetScreen } from "./features/timesheets/detail"
import { TimesheetsScreen } from "./features/timesheets/list"
import type { Routes } from "./navigation"
import { text } from "./shared/content"
import { Action, Busy, Copy, Feedback, Page, Theme, useTheme } from "./shared/ui"

const Stack = createNativeStackNavigator<Routes>()

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <Page>
        <Copy kind="title">{text("app.name")}</Copy>
        <Copy>{text("app.reopen")}</Copy>
      </Page>
    ) : (
      this.props.children
    )
  }
}

function Root() {
  const session = useSession()
  const connected = useConnectedFlow(session.signInConnected)
  const palette = useTheme()
  const dark = useColorScheme() === "dark"
  const access = session.access
  const navigationTheme = dark ? DarkTheme : DefaultTheme
  const theme = {
    ...navigationTheme,
    colors: {
      ...navigationTheme.colors,
      background: palette.background,
      card: palette.surface,
      primary: palette.action,
      text: palette.ink,
      border: palette.line,
    },
  }
  const indicator = <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
  if (session.loading || session.error)
    return (
      <SafeAreaProvider>
        {indicator}
        <Page>
          {session.loading ? (
            <Busy />
          ) : (
            <>
              <Copy kind="title">{text("app.name")}</Copy>
              <Feedback error={session.error} retry={() => void session.restore()} />
              <Action
                label={text("account.signOutLocal")}
                kind="secondary"
                onPress={() =>
                  Alert.alert(text("account.signOutTitle"), text("account.lockedSignOut"), [
                    { text: text("common.dismiss"), style: "cancel" },
                    {
                      text: text("account.signOutLocal"),
                      style: "destructive",
                      onPress: () => void session.signOut(true).catch(() => undefined),
                    },
                  ])
                }
              />
            </>
          )}
        </Page>
      </SafeAreaProvider>
    )

  const root =
    access?.user.member.role === "admin"
      ? "Setup"
      : access?.user.member.role === "supervisor"
        ? "Schedule"
        : "Today"
  const navigator = (
    <NavigationContainer theme={theme}>
      {access ? (
        <Stack.Navigator initialRouteName={root}>
          {access.user.member.role === "admin" ? (
            <Stack.Screen name="Setup" component={SetupScreen} options={{ title: text("app.name") }} />
          ) : (
            <>
              <Stack.Screen name="Today" component={TodayScreen} options={{ title: text("app.name") }} />
              <Stack.Screen name="Schedule" component={ScheduleScreen} options={{ title: text("nav.schedule") }} />
              <Stack.Screen name="Shift" component={ShiftScreen} options={{ title: text("nav.detail") }} />
              <Stack.Screen name="Tasks" component={TasksScreen} options={{ title: text("task.title") }} />
              <Stack.Screen name="Task" component={TaskScreen} options={{ title: text("task.detail") }} />
              {access.user.member.role === "supervisor" && (
                <Stack.Screen
                  name="ClockReview"
                  component={ClockReviewScreen}
                  options={{ title: text("clock.worklist") }}
                />
              )}
              {access.user.member.role === "supervisor" && (
                <Stack.Screen name="TaskEditor" component={TaskEditor} options={{ title: text("task.detail") }} />
              )}
              {access.user.member.role === "supervisor" && (
                <Stack.Screen
                  name="EditShift"
                  component={ShiftEditor}
                  options={({ route }) => ({ title: text(route.params?.id ? "nav.editShift" : "nav.newShift") })}
                />
              )}
            </>
          )}
          <Stack.Screen name="Timesheets" component={TimesheetsScreen} options={{ title: text("period.title") }} />
          <Stack.Screen name="Timesheet" component={TimesheetScreen} options={{ title: text("period.title") }} />
          <Stack.Screen name="Account" component={AccountScreen} options={{ title: text("nav.account") }} />
        </Stack.Navigator>
      ) : (
        <Stack.Navigator>
          <Stack.Screen name="SignIn" options={{ title: text("app.name") }}>
            {() => <AuthScreen onSignIn={session.signIn} connected={connectedAuth ? connected : undefined} />}
          </Stack.Screen>
        </Stack.Navigator>
      )}
    </NavigationContainer>
  )
  return (
    <SafeAreaProvider>
      {indicator}
      {access ? (
        <WorkspaceSession
          key={`${access.user.business.id}:${access.user.member.id}`}
          access={access}
          onUnauthorized={() => void session.clear().catch(() => undefined)}
        >
          {access.user.member.role === "staff" && <TaskDelivery />}
          {navigator}
        </WorkspaceSession>
      ) : (
        navigator
      )}
    </SafeAreaProvider>
  )
}

export default function App() {
  return (
    <Theme>
      <ErrorBoundary>
        <Root />
      </ErrorBoundary>
    </Theme>
  )
}
