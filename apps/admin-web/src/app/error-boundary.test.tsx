import { beforeEach, expect, it, mock } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

const captureError = mock<(error: unknown) => string | null>(() => 'evt-123');
// bun shares module mocks across test files: keep every real export.
const sentry = await import('@/shared/lib/sentry');
mock.module('@/shared/lib/sentry', () => ({ ...sentry, captureError }));

const { ErrorBoundary } = await import('./error-boundary');

// mockReset also drops an implementation a test set, so test order never matters.
beforeEach(() => {
  captureError.mockReset();
  captureError.mockImplementation(() => 'evt-123');
});

/** Drives the boundary through React's error lifecycle without a DOM. */
function crash(error: Error) {
  const boundary = new ErrorBoundary({ children: null });
  boundary.setState = ((update: object) => {
    boundary.state = { ...boundary.state, ...update };
  }) as typeof boundary.setState;
  boundary.state = {
    ...boundary.state,
    ...ErrorBoundary.getDerivedStateFromError(),
  };
  boundary.componentDidCatch(error);
  return renderToStaticMarkup(boundary.render() as ReactElement);
}

it('reports the error and shows the event id, never the error message', () => {
  const error = new Error('duplicate key (email)=(ana@example.com)');
  const html = crash(error);
  expect(captureError).toHaveBeenCalledWith(error);
  expect(html).toContain('evt-123');
  expect(html).not.toContain('ana@example.com');
});

it('shows no report id when reporting is off', () => {
  captureError.mockImplementation(() => null);
  const html = crash(new Error('secret detail'));
  expect(html).not.toContain('ID de reporte');
  expect(html).not.toContain('secret detail');
  expect(html).toContain('Algo salió mal');
});
