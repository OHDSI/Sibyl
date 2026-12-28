import { buildVuetifyOptions } from '@ohdsi/atlas-ui';

// Read host's shared Vuetify config if available; otherwise use minimal fallback.
// The host exposes its actual `buildVuetifyOptions()` output on window so the
// plugin's components inherit the same density, rounding, and variant defaults
// without hand-mirroring (which would silently drift if the host's theme changed).
export function editorDefaults() {
  const config = typeof window === 'undefined' ? undefined
    : (window as Window & { __atlasUiConfig?: ReturnType<typeof buildVuetifyOptions> }).__atlasUiConfig;
  const defaults = config?.defaults ?? buildVuetifyOptions().defaults;
  // Apply Atlas theme colors only to this plugin, including teleported menus.
  return {
    ...defaults,
    VCheckbox: { color: 'primary', hideDetails: 'auto', ...defaults?.VCheckbox },
    VSwitch: { color: 'primary', hideDetails: 'auto', ...defaults?.VSwitch },
    VSelect: { color: 'primary', ...defaults?.VSelect },
    VTextField: { color: 'primary', ...defaults?.VTextField },
    VTextarea: { variant: 'outlined', color: 'primary', ...defaults?.VTextarea },
  };
}
