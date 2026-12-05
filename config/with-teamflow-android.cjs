const { X509Certificate } = require("node:crypto")
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs")
const path = require("node:path")
const { connectedInputs } = require("./release.cjs")
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withMainApplication,
  withSettingsGradle,
} = require("expo/config-plugins")

function replace(source, marker, value) {
  if (!source.includes(marker))
    throw new Error("The Expo Android template changed. Review the TeamFlow release mod.")
  return source.replace(marker, value)
}

module.exports = (config, release) => {
  config = withAppBuildGradle(config, (mod) => {
    const expected = release
      ? {
          EXPO_PUBLIC_TEAMFLOW_PROFILE: release.profile,
          EXPO_PUBLIC_TEAMFLOW_API_ORIGIN: release.origin,
          TEAMFLOW_ANDROID_APPLICATION_ID: release.applicationId,
          TEAMFLOW_ANDROID_VERSION_CODE: release.versionCode,
          TEAMFLOW_ANDROID_PREVIOUS_VERSION_CODE: release.previous,
          ...(release.connected
            ? {
                [connectedInputs.issuer]: release.connected.issuer,
                [connectedInputs.key]: release.connected.key,
                [connectedInputs.providers]: release.connected.providers,
                [connectedInputs.callback]: release.connected.callback,
              }
            : {}),
        }
      : {}
    const gradle = readFileSync(path.join(__dirname, "teamflow-release.gradle"), "utf8").replace(
      "/* PROFILE */ [:]",
      `[${
        Object.entries(expected)
          .map(([key, value]) => `${key}: '${value}'`)
          .join(", ") || ":"
      }]`,
    )
    let source = mod.modResults.contents
    if (source.includes("def teamflowExpected")) {
      if (source.includes(gradle)) return mod
      throw new Error("Use a fresh generated Android project for the changed TeamFlow profile.")
    }
    source = replace(source, "android {", `${gradle}\nandroid {`)
    source = replace(
      source,
      "signingConfigs {",
      `signingConfigs {
        if (teamflowSigningReady) {
            teamflowUpload {
                storeFile file(System.getenv('TEAMFLOW_ANDROID_KEYSTORE'))
                storePassword System.getenv('TEAMFLOW_ANDROID_STORE_PASSWORD')
                keyAlias System.getenv('TEAMFLOW_ANDROID_KEY_ALIAS')
                keyPassword System.getenv('TEAMFLOW_ANDROID_KEY_PASSWORD')
            }
        }`,
    )
    source = replace(
      source,
      "signingConfig signingConfigs.debug\n            def enableShrinkResources",
      "if (teamflowSigningReady) signingConfig signingConfigs.teamflowUpload\n            def enableShrinkResources",
    )
    mod.modResults.contents = source
    return mod
  })

  if (!release) return config

  config = withSettingsGradle(config, (mod) => {
    const exclude =
      "expoAutolinking.exclude = ['expo-dev-client', 'expo-dev-launcher', 'expo-dev-menu', 'expo-dev-menu-interface']"
    if (!mod.modResults.contents.includes(exclude)) {
      mod.modResults.contents = replace(
        mod.modResults.contents,
        "expoAutolinking.useExpoModules()",
        `${exclude}\nexpoAutolinking.useExpoModules()`,
      )
    }
    return mod
  })
  config = withGradleProperties(config, (mod) => {
    const values = {
      reactNativeArchitectures: release.profile === "rehearsal" ? "arm64-v8a,x86_64" : "arm64-v8a",
      EX_DEV_CLIENT_NETWORK_INSPECTOR: "false",
    }
    mod.modResults = mod.modResults.filter((item) => item.type !== "property" || !(item.key in values))
    for (const [key, value] of Object.entries(values)) mod.modResults.push({ type: "property", key, value })
    return mod
  })
  config = withAndroidManifest(config, (mod) => {
    const application = mod.modResults.manifest.application[0].$
    application["android:usesCleartextTraffic"] = "false"
    application["android:networkSecurityConfig"] = "@xml/teamflow_network_security"
    application["android:fullBackupContent"] = "@xml/teamflow_backup"
    application["android:dataExtractionRules"] = "@xml/teamflow_transfer"
    return mod
  })
  config = withMainApplication(config, (mod) => {
    if (mod.modResults.contents.includes("setOkHttpClientFactory")) return mod
    mod.modResults.contents = replace(
      mod.modResults.contents,
      "    super.onCreate()",
      `    super.onCreate()
    com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
      com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(this, 0)
        .followRedirects(false).followSslRedirects(false).build()
    }`,
    )
    return mod
  })
  return withDangerousMod(config, [
    "android",
    (mod) => {
      const res = path.join(mod.modRequest.platformProjectRoot, "app", "src", "main", "res")
      let anchors = '<trust-anchors><certificates src="system"/></trust-anchors>'
      let domain = ""
      if (release.profile === "rehearsal") {
        const certificate = new X509Certificate(readFileSync(process.env.TEAMFLOW_REHEARSAL_CA_FILE ?? ""))
        if (!certificate.ca || !certificate.verify(certificate.publicKey))
          throw new Error("Provide the rehearsal root CA.")
        mkdirSync(path.join(res, "raw"), { recursive: true })
        writeFileSync(path.join(res, "raw", "teamflow_rehearsal_ca.pem"), certificate.toString())
        anchors = '<trust-anchors><certificates src="@raw/teamflow_rehearsal_ca"/></trust-anchors>'
        domain = `<domain-config cleartextTrafficPermitted="false"><domain includeSubdomains="false">${new URL(release.origin).hostname}</domain>${anchors}</domain-config>`
        anchors = '<trust-anchors><certificates src="system"/></trust-anchors>'
      }
      const xml = path.join(res, "xml")
      mkdirSync(xml, { recursive: true })
      const writeXml = (name, body) =>
        writeFileSync(path.join(xml, name), `<?xml version="1.0" encoding="utf-8"?>\n${body}\n`)
      const data = [
        "root",
        "file",
        "database",
        "sharedpref",
        "external",
        "device_root",
        "device_file",
        "device_database",
        "device_sharedpref",
      ]
        .map((name) => `<exclude domain="${name}" path="."/>`)
        .join("")
      writeXml("teamflow_backup.xml", `<full-backup-content>${data}</full-backup-content>`)
      writeXml(
        "teamflow_transfer.xml",
        `<data-extraction-rules><cloud-backup>${data}</cloud-backup><device-transfer>${data}</device-transfer></data-extraction-rules>`,
      )
      writeXml(
        "teamflow_network_security.xml",
        `<network-security-config><base-config cleartextTrafficPermitted="false">${anchors}</base-config>${domain}</network-security-config>`,
      )
      return mod
    },
  ])
}
