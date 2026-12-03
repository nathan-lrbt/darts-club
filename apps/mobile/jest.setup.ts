// The native Sentry SDK cannot run under Jest; tests assert on these mocks instead.
jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  setUser: jest.fn(),
  wrap: <T>(component: T) => component,
}));
