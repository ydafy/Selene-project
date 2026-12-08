import { expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { useNow } from './use-now';

function Probe() {
  return <>{useNow()}</>;
}

it('gives the screen the current time in ms', () => {
  const before = Date.now() - 1;
  const value = Number(renderToStaticMarkup(<Probe />));
  expect(value).toBeGreaterThanOrEqual(before - 30_000);
  expect(value).toBeLessThanOrEqual(Date.now());
});
