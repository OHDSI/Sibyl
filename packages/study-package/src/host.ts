interface HostWindow {
  __networkPluginConfig?: { proxyUrl?: string }
}

/**
 * Path of the hades-api function. Standalone Trex mounts functions under
 * /plugins/<plugin>; a host that injects its own network proxyUrl mounts them
 * at the root. Same rule as functionBase in plugins/network/src/config.ts.
 */
export function hadesPath(): string {
  const proxyUrl = (globalThis as HostWindow).__networkPluginConfig?.proxyUrl
  const hosted = proxyUrl !== undefined && !proxyUrl.endsWith('/plugins/network-api')
  return hosted ? '/hades-api' : '/plugins/hades-api/hades-api'
}
