import { onBeforeUnmount, onMounted } from 'vue';

// Builds the `beforeunload` handler. The getter is read at event time.
// preventDefault() and returnValue = '' are both needed across browsers
// to show the native "Leave site?" dialog.
export function createBeforeUnloadHandler(
  isDirty: () => boolean,
): (event: BeforeUnloadEvent) => void {
  return (event) => {
    if (!isDirty()) return;
    event.preventDefault();
    event.returnValue = '';
  };
}

// Asks the browser to confirm closing/reloading/leaving the page while
// isDirty() is true. The listener is removed on unmount (this plugin is a
// single-spa parcel and is unmounted when the user navigates away).
export function useBeforeUnloadGuard(isDirty: () => boolean): void {
  const handler = createBeforeUnloadHandler(isDirty);
  onMounted(() => {
    window.addEventListener('beforeunload', handler);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', handler);
  });
}
