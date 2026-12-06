import { expect, mock, test } from 'bun:test';
import React from 'react';

// Bun shares its module registry across suite files; a child isolates the RN mocks
// from unrelated tests that have already imported the native entrypoint.
if (process.env.SELENE_GLOBAL_ERROR_MOUNT_CHILD !== '1') {
  test('mounts the global error boundary in an isolated Bun process', () => {
    const child = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.path],
      env: { ...process.env, SELENE_GLOBAL_ERROR_MOUNT_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    if (child.exitCode !== 0)
      throw new Error(new TextDecoder().decode(child.stderr));
    expect(child.exitCode).toBe(0);
  });
} else {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

  const host =
    (name: string) =>
    ({
      children,
      ...props
    }: React.PropsWithChildren<Record<string, unknown>>) =>
      React.createElement(name, props, children);

  let nextEventId: string | null = null;
  const captureError = mock((error: unknown) => (error ? nextEventId : null));

  const hideAsync = mock(async () => {});
  mock.module('expo-router', () => ({ SplashScreen: { hideAsync } }));
  mock.module('react-native', () => ({
    StyleSheet: { flatten: (style: unknown) => style },
  }));
  mock.module('@/shared/lib/sentry', () => ({ captureError }));
  mock.module('react-native-reanimated', () => ({
    default: { View: host('AnimatedView') },
    withSpring: (value: number) => value,
  }));
  mock.module('@shopify/restyle', () => ({
    ThemeProvider: host('ThemeProvider'),
    useTheme: () => ({ colors: { error: 'red' } }),
  }));
  mock.module('react-native-paper', () => ({
    PaperProvider: host('PaperProvider'),
  }));
  mock.module('@/shared/theme', () => ({
    theme: { colors: { error: 'red' } },
    paperTheme: {},
  }));
  mock.module('@/shared/theme/shared-styles', () => ({
    getSharedStyles: () => ({ monoText: {} }),
  }));
  mock.module('@/shared/ui/base', () => ({
    Box: host('Box'),
    Text: host('Text'),
  }));
  mock.module('@/shared/ui/button/primary-button', () => ({
    PrimaryButton: ({
      children,
      onPress,
    }: React.PropsWithChildren<{ onPress?: () => void }>) =>
      React.createElement(
        'Pressable',
        { accessible: true, onPress },
        React.createElement('Text', null, children),
      ),
  }));
  mock.module('react-i18next', () => ({
    useTranslation: (namespace: string) => ({
      t: (key: string, values?: Record<string, string>) =>
        `${namespace}:${key}${values ? ':' + JSON.stringify(values) : ''}`,
    }),
  }));

  const { fireEvent, render } = await import('@testing-library/react-native');
  const { GlobalErrorBoundary } = await import('./global-error-boundary');

  const texts = (view: Awaited<ReturnType<typeof render>>) =>
    view.container
      .queryAll((node) => node.type === 'Text')
      .map((node) => [node.props.children].flat().join(''));

  test('reports the error once and shows the Sentry event id as REPORT_ID', async () => {
    captureError.mockClear();
    nextEventId = '0123456789abcdef0123456789abcdef';
    const error = new Error('boom');
    const retry = mock(async () => {});

    const view = await render(
      <GlobalErrorBoundary error={error} retry={retry} />,
    );

    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(error);
    expect(texts(view)).toContain(
      'common:globalError.reportId:{"id":"0123456789abcdef0123456789abcdef"}',
    );
    expect(texts(view)).toContain('common:globalError.title');
    expect(
      view.container.queryAll((node) => node.type === 'ThemeProvider'),
    ).toHaveLength(1);

    await fireEvent.press(
      view.container.queryAll((node) => node.type === 'Pressable')[0],
    );
    expect(retry).toHaveBeenCalledTimes(1);
  });

  test('shows no REPORT_ID when Sentry returned no event id', async () => {
    captureError.mockClear();
    hideAsync.mockClear();
    nextEventId = null;
    const error = new Error('boom');

    const view = await render(
      <GlobalErrorBoundary error={error} retry={async () => {}} />,
    );

    expect(captureError).toHaveBeenCalledTimes(1);
    expect(captureError).toHaveBeenCalledWith(error);
    expect(
      texts(view).filter((text) => text.includes('globalError.reportId')),
    ).toEqual([]);
    expect(texts(view)).toContain('common:globalError.title');
  });

  test('hides the native splash, which the replaced root layout would have hidden', async () => {
    hideAsync.mockClear();

    await render(
      <GlobalErrorBoundary error={new Error('boom')} retry={async () => {}} />,
    );

    expect(hideAsync).toHaveBeenCalledTimes(1);
  });
}
