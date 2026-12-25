import { h, createApp } from 'vue';
import { setAuthTokenSource } from './api/authToken';
import { createPinia } from 'pinia';
import { buildVuetifyOptions } from '@ohdsi/atlas-ui';
import { createVuetify } from 'vuetify';
import { aliases, mdi } from 'vuetify/iconsets/mdi';
import singleSpaVue from 'single-spa-vue';
import StrategusApp from './StrategusApp.vue';

const CSS_LINK_ID = 'strategus-plugin-styles';

function injectPluginCss(uiFilesUrl: string): Promise<void> {
  const existing = document.getElementById(CSS_LINK_ID) as HTMLLinkElement | null;
  if (existing) {
    return existing.dataset.loaded === 'true'
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          existing.addEventListener('load', () => resolve(), { once: true });
          existing.addEventListener('error', () => resolve(), { once: true });
        });
  }
  // uiFilesUrl is the plugin's public directory (e.g. "/plugins/strategus-plugin/")
  // The CSS file lives directly inside that directory
  const base = uiFilesUrl
    ? uiFilesUrl.replace(/\/$/, '')
    : `${window.location.origin}/plugins/strategus-plugin`;
  return new Promise<void>((resolve) => {
    const link = document.createElement('link');
    link.id = CSS_LINK_ID;
    link.rel = 'stylesheet';
    link.href = base + '/style.css';
    // Resolve on load so mount() never paints before CSS applies; resolve (not
    // reject) on error so a missing file can't hang the parcel forever.
    link.addEventListener('load', () => { link.dataset.loaded = 'true'; resolve(); }, { once: true });
    link.addEventListener('error', () => { link.dataset.loaded = 'true'; resolve(); }, { once: true }); // mark settled so a remount doesn't await a dead listener
    document.head.appendChild(link);
  });
}

function injectMdiCss(): void {
  if (typeof document.fonts !== 'undefined' && document.fonts.check?.('16px "Material Design Icons"')) {
    return; // host already provides MDI
  }
  console.warn('[strategus] MDI font not present from host; icons may be missing.');
}

export interface PluginProps {
  name: string;
  mountParcel: unknown;
  singleSpa: unknown;
  uiFilesUrl?: string;
  authContext: {
    user: { id: string; username: string; email?: string; permissions: string[] } | null;
    token: string | null;
    isAuthenticated: boolean;
    hasPermission: (permission: string) => boolean;
  };
  messageBus: {
    send: <T = unknown>(type: string, payload: T) => void;
    request: <TReq = unknown, TRes = unknown>(type: string, payload: TReq) => Promise<TRes>;
    subscribe: <T = unknown>(type: string, callback: (payload: T) => void) => () => void;
  };
}

// Read host's shared Vuetify config if available; otherwise use minimal fallback.
// The host exposes its actual `buildVuetifyOptions()` output on window so the
// plugin's components inherit the same density, rounding, and variant defaults
// without hand-mirroring (which would silently drift if the host's theme changed).
function getSharedDefaults() {
  const config = typeof window === 'undefined' ? undefined
    : (window as Window & { __atlasUiConfig?: ReturnType<typeof buildVuetifyOptions> }).__atlasUiConfig;
  return config?.defaults ?? buildVuetifyOptions().defaults;
}

const vuetify = createVuetify({
  theme: false as never,  // host's CSS already provides theme via :root tokens
  icons: {
    defaultSet: 'mdi',
    aliases,
    sets: { mdi },
  },
  defaults: getSharedDefaults(),
});

const vueLifecycles = singleSpaVue({
  createApp,
  appOptions: {
    render() {
      return h(StrategusApp, {
        authContext: (this as unknown as PluginProps).authContext,
        messageBus: (this as unknown as PluginProps).messageBus,
      });
    },
  },
  handleInstance(app) {
    const pinia = createPinia();
    app.use(pinia);
    app.use(vuetify);
  },
});

export const bootstrap = async (props: PluginProps) => {
  const authContext = props.authContext;
  setAuthTokenSource(() => authContext?.token ?? null);
  const baseUrl = props.uiFilesUrl ?? '';
  await injectPluginCss(baseUrl);
  injectMdiCss();
  return vueLifecycles.bootstrap(props);
};

export const mount = vueLifecycles.mount;

export const unmount = async (props: PluginProps) => {
  return vueLifecycles.unmount(props);
};
