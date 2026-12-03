import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { defineComponent, h } from "vue";
import { mount, flushPromises } from "@vue/test-utils";

// The real editor pulls in kernels and the store; NotebookApp only cares about
// the `id` it passes down and the events that come back up.
vi.mock("./views/NotebookEditorView.vue", () => ({
  default: defineComponent({
    name: "NotebookEditorView",
    props: { id: { type: String, default: null } },
    emits: ["back", "saved", "active-change"],
    setup: () => () => h("div", { class: "editor-stub" }),
  }),
}));
vi.mock("./views/NotebookListView.vue", () => ({
  default: defineComponent({
    name: "NotebookListView",
    setup: () => () => h("div", { class: "list-stub" }),
  }),
}));

import NotebookApp from "./NotebookApp.vue";

const passthrough = defineComponent({
  setup: (_p, { slots }) => () => h("div", slots.default?.()),
});

function app(send = vi.fn()) {
  const wrapper = mount(NotebookApp, {
    props: { messageBus: { send } },
    global: { stubs: { "v-app": passthrough, "v-main": passthrough, VApp: passthrough, VMain: passthrough } },
  });
  return { wrapper, send };
}

function editor(wrapper: ReturnType<typeof mount>) {
  return wrapper.findComponent({ name: "NotebookEditorView" });
}

describe("NotebookApp URL sync", () => {
  let replaceState: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    window.history.replaceState(null, "", "#/plugins/notebook-plugin/?open=A");
    replaceState = vi.spyOn(window.history, "replaceState");
  });

  afterEach(() => {
    replaceState.mockRestore();
  });

  it("opens the deep-linked notebook without rewriting the URL", async () => {
    const { wrapper } = app();
    await flushPromises();
    expect(editor(wrapper).props("id")).toBe("A");
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("rewrites ?open= to the notebook the editor switched to", async () => {
    const { wrapper } = app();
    await flushPromises();
    editor(wrapper).vm.$emit("active-change", "B");
    await flushPromises();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState.mock.calls[0][2]).toBe("#/plugins/notebook-plugin/?open=B");
    expect(window.location.hash).toBe("#/plugins/notebook-plugin/?open=B");
  });

  it("replaces the current history entry instead of asking the host to navigate", async () => {
    const before = window.history.length;
    const { wrapper, send } = app();
    await flushPromises();
    editor(wrapper).vm.$emit("active-change", "B");
    await flushPromises();
    expect(window.history.length).toBe(before);
    expect(send).not.toHaveBeenCalled();
  });

  it("replaces ?new=1 with the created notebook's id", async () => {
    window.history.replaceState(null, "", "#/plugins/notebook-plugin/?new=1");
    replaceState.mockClear();
    const { wrapper } = app();
    await flushPromises();
    editor(wrapper).vm.$emit("active-change", "B");
    await flushPromises();
    expect(window.location.hash).toBe("#/plugins/notebook-plugin/?open=B");
  });

  it("encodes the id", async () => {
    const { wrapper } = app();
    await flushPromises();
    editor(wrapper).vm.$emit("active-change", "a b&c");
    await flushPromises();
    expect(window.location.hash).toBe("#/plugins/notebook-plugin/?open=a%20b%26c");
  });

  it("drops the deleted notebook's id from the URL", async () => {
    const { wrapper } = app();
    await flushPromises();
    editor(wrapper).vm.$emit("active-change", null);
    await flushPromises();
    expect(window.location.hash).toBe("#/plugins/notebook-plugin/?new=1");
  });

  it("keeps the host router's history state and points its `current` at the new URL", async () => {
    // vue-router stores its position here and re-applies `current` to this
    // entry on the next push, which would otherwise restore the old ?open=.
    window.history.replaceState(
      { back: "/plugins/studies-plugin/", current: "/plugins/notebook-plugin/?open=A", position: 3 },
      "",
      "#/plugins/notebook-plugin/?open=A",
    );
    replaceState.mockClear();
    const { wrapper } = app();
    await flushPromises();
    editor(wrapper).vm.$emit("active-change", "B");
    await flushPromises();
    expect(replaceState.mock.calls[0][0]).toEqual({
      back: "/plugins/studies-plugin/",
      current: "/plugins/notebook-plugin/?open=B",
      position: 3,
    });
  });

  it("does nothing when the URL already points at that notebook", async () => {
    const { wrapper } = app();
    await flushPromises();
    editor(wrapper).vm.$emit("active-change", "A");
    await flushPromises();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("leaves the URL alone when the host is not hash-routed", async () => {
    window.history.replaceState(null, "", "#/plugins/notebook-plugin/?open=A");
    const { wrapper } = app();
    await flushPromises();
    window.history.replaceState(null, "", window.location.pathname);
    replaceState.mockClear();
    editor(wrapper).vm.$emit("active-change", "B");
    await flushPromises();
    expect(replaceState).not.toHaveBeenCalled();
  });
});
