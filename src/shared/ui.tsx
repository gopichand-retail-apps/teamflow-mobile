import { createContext, type ReactNode, useContext } from "react"
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native"
import type { ApiError } from "../data/api"
import { errorText, text } from "./content"

const light = {
  background: "#F4F5FA",
  surface: "#FFFFFF",
  ink: "#151728",
  muted: "#51566E",
  line: "#B9BDD0",
  controlLine: "#7C829C",
  action: "#3730A3",
  buttonText: "#FFFFFF",
  selected: "#ECEBFF",
  danger: "#9B1C30",
  warning: "#804B0B",
  success: "#185B43",
  disabled: "#E3E5EF",
}
const dark: typeof light = {
  background: "#11121D",
  surface: "#151728",
  ink: "#F4F2FF",
  muted: "#B9BED3",
  line: "#676D87",
  controlLine: "#7C82A1",
  action: "#C9C4FF",
  buttonText: "#1C154C",
  selected: "#302B57",
  danger: "#FFB5BF",
  warning: "#FFD292",
  success: "#8FE0B9",
  disabled: "#272A3D",
}
export const ThemeContext = createContext(light)
export const useTheme = () => useContext(ThemeContext)
export function Theme({ children }: { children: ReactNode }) {
  const scheme = useColorScheme()
  return <ThemeContext.Provider value={scheme === "dark" ? dark : light}>{children}</ThemeContext.Provider>
}
export function Page({ children }: { children: ReactNode }) {
  const theme = useTheme()
  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
    >
      <View style={styles.page}>{children}</View>
    </ScrollView>
  )
}
export function Panel({ children }: { children: ReactNode }) {
  const theme = useTheme()
  return (
    <View style={[styles.panel, { backgroundColor: theme.surface, borderColor: theme.line }]}>{children}</View>
  )
}
export function Columns({ left, right }: { left: ReactNode; right: ReactNode }) {
  const { width, fontScale } = useWindowDimensions()
  const split = width >= 840 && fontScale <= 1.25
  return (
    <View style={[styles.stack, split && styles.split]}>
      <View style={[styles.stack, split && styles.column]}>{left}</View>
      <View style={[styles.stack, split && styles.column]}>{right}</View>
    </View>
  )
}
export function Copy({
  children,
  kind = "body",
}: {
  children: ReactNode
  kind?: "title" | "section" | "body" | "muted" | "error" | "success" | "warning"
}) {
  const theme = useTheme()
  const heading = kind === "title" || kind === "section"
  const color =
    kind === "muted"
      ? theme.muted
      : kind === "error"
        ? theme.danger
        : kind === "success"
          ? theme.success
          : kind === "warning"
            ? theme.warning
            : theme.ink
  return (
    <Text
      accessibilityRole={heading ? "header" : undefined}
      style={{
        color,
        fontSize: kind === "title" ? 28 : kind === "section" ? 20 : kind === "muted" ? 14 : 16,
        fontWeight: heading ? "700" : "400",
      }}
    >
      {children}
    </Text>
  )
}
export function Action({
  label,
  onPress,
  kind = "primary",
  disabled = false,
  selected,
  testID,
}: {
  label: string
  onPress: () => void
  kind?: "primary" | "secondary" | "danger"
  disabled?: boolean
  selected?: boolean
  testID?: string
}) {
  const theme = useTheme()
  const filled = kind === "primary" && !disabled
  const backgroundColor = disabled
    ? theme.disabled
    : filled
      ? theme.action
      : selected
        ? theme.selected
        : theme.surface
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { backgroundColor, borderColor: filled ? theme.action : theme.controlLine, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <Text
        style={{
          color: filled ? theme.buttonText : kind === "danger" ? theme.danger : theme.ink,
          fontWeight: "700",
          fontSize: 16,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
export function Field({ label, invalid, ...input }: TextInputProps & { label: string; invalid?: boolean }) {
  const theme = useTheme()
  return (
    <View style={styles.field}>
      <Copy>{label}</Copy>
      <TextInput
        {...input}
        accessibilityLabel={label}
        autoCapitalize={input.autoCapitalize ?? "none"}
        placeholderTextColor={theme.muted}
        style={[styles.input, { color: theme.ink, borderColor: invalid ? theme.danger : theme.controlLine }]}
      />
      {invalid && <Copy kind="error">{text("error.invalidField")}</Copy>}
    </View>
  )
}
export function Feedback({ error, retry }: { error?: Error | null; retry?: () => void }) {
  if (!error) return null
  const issue = "code" in error ? (error as ApiError) : undefined
  return (
    <View accessibilityLiveRegion="polite" style={styles.stack}>
      <Copy kind="error">{errorText(issue?.code ?? "DEFAULT")}</Copy>
      {issue?.correlationId && (
        <Copy kind="muted">{text("common.reference", { reference: issue.correlationId.slice(0, 8) })}</Copy>
      )}
      {retry && <Action kind="secondary" onPress={retry} label={text("common.retry")} />}
    </View>
  )
}
export function Busy() {
  const theme = useTheme()
  return (
    <View accessibilityLiveRegion="polite" style={styles.loading}>
      <ActivityIndicator color={theme.action} />
      <Copy kind="muted">{text("common.loading")}</Copy>
    </View>
  )
}
export const styles = StyleSheet.create({
  page: { width: "100%", maxWidth: 1160, alignSelf: "center", padding: 16, paddingBottom: 32, gap: 16 },
  panel: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 12 },
  stack: { gap: 12 },
  split: { flexDirection: "row", alignItems: "flex-start" },
  column: { flex: 1 },
  field: { gap: 4 },
  input: { minHeight: 50, borderWidth: 1, borderRadius: 8, padding: 12, fontSize: 16 },
  action: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  loading: { alignItems: "center", padding: 24, gap: 12 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
})
