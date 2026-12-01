import releaseConfig from "./config/release.cjs"

export default ({ config }) => {
  const profile = process.env.EXPO_PUBLIC_TEAMFLOW_PROFILE ?? "local"
  if (profile === "local") {
    return { ...config, plugins: [...config.plugins, "./config/with-teamflow-android.cjs"] }
  }

  const release = releaseConfig.androidRelease(process.env)
  return {
    ...config,
    name: profile === "production" ? config.name : `TeamFlow ${profile}`,
    scheme: release.applicationId,
    android: {
      ...config.android,
      package: release.applicationId,
      versionCode: release.versionCode,
      blockedPermissions: [
        ...config.android.blockedPermissions,
        "android.permission.ACCESS_LOCAL_NETWORK",
        "android.permission.CHANGE_WIFI_MULTICAST_STATE",
      ],
    },
    plugins: [
      ...config.plugins.filter((plugin) => plugin[0] !== "expo-dev-client"),
      ["./config/with-teamflow-android.cjs", release],
    ],
  }
}
