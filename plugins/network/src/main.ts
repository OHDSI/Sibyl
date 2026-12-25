import { h, createApp } from 'vue';
import { setAuthTokenSource } from './api/authToken';
import { createPinia } from 'pinia';
import { buildVuetifyOptions } from '@ohdsi/atlas-ui';
import { createVuetify } from 'vuetify';
import { aliases, mdi } from 'vuetify/iconsets/mdi';
import singleSpaVue from 'single-spa-vue';
import NetworkApp from './NetworkApp.vue';

const CSS_LINK_ID = 'network-plugin-styles';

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
  const base = uiFilesUrl
    ? uiFilesUrl.replace(/\/$/, '')
    : `${window.location.origin}/plugins/network-plugin`;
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
  console.warn('[network] MDI font not present from host; icons may be missing.');
}

export interface PluginProps {
  name: string;
  uiFilesUrl?: string;
  authContext?: unknown;
  messageBus?: unknown;
  section?: 'main' | 'configuration';
}

// Embedded plugins inherit the host's theme. Standalone previews use Atlas defaults.
const hostDefaults = (window as Window & {
  __atlasUiConfig?: { defaults?: ReturnType<typeof buildVuetifyOptions>['defaults'] };
}).__atlasUiConfig?.defaults;

const vuetify = createVuetify({
  ...(hostDefaults ? { theme: false as const, defaults: hostDefaults } : buildVuetifyOptions()),
  icons: { defaultSet: 'mdi', aliases, sets: { mdi } },
});

const vueLifecycles = singleSpaVue({
  createApp,
  appOptions: {
    render() {
      return h(NetworkApp, { section: (this as PluginProps).section });
    },
  },
  handleInstance(app) {
    app.use(createPinia());
    app.use(vuetify);
  },
});

export const bootstrap = async (props: PluginProps) => {
  const authContext = props.authContext as { token?: string | null } | undefined;
  setAuthTokenSource(() => authContext?.token ?? null);
  await injectPluginCss(props.uiFilesUrl ?? '');
  injectMdiCss();
  return vueLifecycles.bootstrap(props);
};

export const mount = vueLifecycles.mount;

export const unmount = async (props: PluginProps) => {
  return vueLifecycles.unmount(props);
};
