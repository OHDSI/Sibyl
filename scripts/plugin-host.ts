// A single-spa host fixture shared by the independently installed Vue packages.
export function hostProps(name: string) {
  const domElement = document.createElement('div');
  document.body.appendChild(domElement);
  const messages: Array<[string, unknown]> = [];
  const props = {
    name, domElement, mountParcel: () => { throw new Error('Unexpected child parcel'); },
    singleSpa: {}, uiFilesUrl: '/assets/' + name + '/',
    authContext: { user: null, token: 'initial', isAuthenticated: true, hasPermission: () => false },
    messageBus: {
      send: (type: string, payload: unknown) => { messages.push([type, payload]); },
      request: async (): Promise<never> => { throw new Error('Unexpected host request'); },
      subscribe: () => () => {},
    },
  };
  return { props, messages };
}
