// The native Sentry SDK cannot run under Jest; tests assert on these mocks instead.
jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  setUser: jest.fn(),
  captureException: jest.fn(),
  wrap: (component: unknown) => component,
}));

// In-memory replacement for the device's secure store.
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItem: jest.fn((k: string) => store.get(k) ?? null),
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});

// The device's preferred languages (French Switzerland unless a test changes it).
jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageTag: 'fr-CH' }]),
}));

// QR rendering needs native SVG; tests check the encoded value instead.
jest.mock('react-native-qrcode-svg', () => {
  const { Text } = jest.requireActual('react-native');
  return ({ value }: { value: string }) => <Text testID="qr-value">{value}</Text>;
});

// The WebView is native: tests read its latest props, call onMessage as the page would,
// and see the scripts injected into it.
jest.mock('react-native-webview', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const state = { props: null as Record<string, unknown> | null, injectJavaScript: jest.fn() };
  const WebView = forwardRef((props: Record<string, unknown>, ref: unknown) => {
    useImperativeHandle(ref, () => ({ injectJavaScript: state.injectJavaScript }));
    state.props = props;
    return <View testID="webview" />;
  });
  return { WebView, __webview: state };
});

// The camera is native: tests read the CameraView props and call onBarcodeScanned.
jest.mock('expo-camera', () => {
  const { View } = jest.requireActual('react-native');
  const state = {
    permission: { granted: true } as { granted: boolean } | null,
    request: jest.fn(),
  };
  return {
    __camera: state,
    useCameraPermissions: () => [state.permission, state.request],
    CameraView: (props: { testID?: string; onBarcodeScanned?: (r: { data: string }) => void }) => (
      <View testID={props.testID} onBarcodeScanned={props.onBarcodeScanned} />
    ),
  };
});

// The native date picker: the iOS component is a stand-in whose onChange tests call;
// the Android dialog is a mock recording its options.
jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: (props: { testID?: string }) => <View {...props} />,
    DateTimePickerAndroid: { open: jest.fn() },
  };
});
