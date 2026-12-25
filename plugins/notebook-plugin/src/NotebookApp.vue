<template>
  <v-app class="notebook-plugin">
    <v-main>
      <!-- Single boxed surface (sidebar-less) matching the Studies layout: one
           card with a padded, scrollable body. Each view renders its own flat
           Embedded Atlas header inside — no nested page-card. -->
      <div class="notebook-layout">
        <div class="notebook-shell">
          <NotebookListView
            v-if="view === 'list'"
            @open="openNotebook"
            @new="newNotebook"
          />
          <NotebookEditorView
            v-else
            :id="activeId"
            @back="goToList"
            @saved="onSaved"
            @active-change="onActiveChange"
          />
        </div>
      </div>
    </v-main>
  </v-app>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue";
import NotebookListView from "./views/NotebookListView.vue";
import NotebookEditorView from "./views/NotebookEditorView.vue";

const props = defineProps<{ messageBus?: unknown }>();

const view = ref<"list" | "editor">("list");
const activeId = ref<string | null>(null);

// The combined Studies overview is the single entry point for browsing studies +
// notebooks, so the notebook plugin no longer surfaces its own standalone list.
// Navigate there instead of rendering NotebookListView.
function goToStudiesOverview(): void {
  (props.messageBus as { send?: (t: string, p: unknown) => void })?.send?.(
    "navigation:request",
    { path: "/plugins/studies-plugin/" },
  );
}

function openNotebook(id: string): void {
  activeId.value = id;
  view.value = "editor";
}

function newNotebook(): void {
  activeId.value = null;
  view.value = "editor";
}

function goToList(): void {
  // Back from the editor returns to the combined Studies overview.
  goToStudiesOverview();
}

function onSaved(id: string): void {
  activeId.value = id;
}

// Under Atlas3's hash routing (createWebHashHistory), query params live in
// window.location.hash (e.g. "#/plugins/notebook-plugin/?new=1"), not
// window.location.search, which is always empty here.
function readHashQuery(): URLSearchParams {
  const hash = window.location.hash || "";
  const i = hash.indexOf("?");
  return i >= 0 ? new URLSearchParams(hash.slice(i + 1)) : new URLSearchParams();
}

// Keeps the deep link in step with the notebook on screen, so a reload or a
// copied URL opens that notebook rather than the one the page was entered with.
// The entry is replaced in place: switching notebooks is not a navigation, and
// Back should still leave the notebook page. The host's only navigation
// message ("navigation:request") always pushes, hence history directly.
function writeHashQuery(query: string): void {
  const hash = window.location.hash || "";
  // No hash route means a host this deep link does not work under anyway.
  if (!hash.startsWith("#/")) return;
  const i = hash.indexOf("?");
  const next = `${i >= 0 ? hash.slice(0, i) : hash}?${query}`;
  if (next === hash) return;
  // vue-router keeps its position in history.state and writes `current` back
  // to this entry's URL on its next push, so it has to follow the new URL.
  const state: unknown = window.history.state;
  const nextState =
    state && typeof state === "object" && typeof (state as { current?: unknown }).current === "string"
      ? { ...state, current: next.slice(1) }
      : state;
  window.history.replaceState(nextState, "", next);
}

function onActiveChange(id: string | null): void {
  activeId.value = id;
  // After a delete nothing is open; ?new=1 is the only other state this page
  // has, and it stops a reload from asking for the deleted notebook.
  writeHashQuery(id ? `open=${encodeURIComponent(id)}` : "new=1");
}

// Deep-link: the Studies "Local" tab navigates here with ?open=<rowId> or
// ?new=1 to jump straight into the editor. Runs once on mount only.
onMounted(() => {
  if (typeof window === "undefined") return;
  const params = readHashQuery();
  const openId = params.get("open");
  if (openId) {
    openNotebook(openId);
  } else if (params.has("new")) {
    newNotebook();
  } else {
    // No deep-link would otherwise show the standalone notebook list; send the
    // user to the combined Studies overview instead.
    goToStudiesOverview();
  }
});
</script>

<style scoped>
.notebook-plugin { background: transparent; }

/* Mirrors the Studies layout so the notebook plugin reads as the same product:
   a single rounded card floating on the page background, its body owning the
   scroll. Sidebar-less (the notebook is its own full detail). */
.notebook-layout {
  height: calc(100vh - 60px);
  padding: 24px;
  background: rgb(var(--v-theme-background));
  overflow: hidden;
}
.notebook-shell {
  display: flex;
  flex-direction: column;
  background: rgb(var(--v-theme-surface));
  border-radius: 12px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .08), 0 8px 24px rgba(15, 23, 42, .04);
  height: 100%;
  overflow: hidden;
}
</style>
