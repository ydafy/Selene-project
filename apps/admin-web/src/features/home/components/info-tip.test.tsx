import { expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { InfoTip } from './info-tip';

// Interaction (hover, focus, click, Escape, a press outside, one open at a
// time) is proven by info-tip-state.test.ts and e2e/admin-web/home.e2e.ts:
// admin-web unit tests have no DOM to fire events in.
it('is a named button after its label, described by its explanation, which starts closed', () => {
  const html = renderToStaticMarkup(
    <InfoTip
      name="Qué es Pagos vencidos"
      text="Pagos a vendedores que ya pasaron su fecha límite."
    >
      <span>Pagos vencidos</span>
    </InfoTip>,
  );
  expect(html).toMatch(/<span>Pagos vencidos<\/span>.*<button/);
  expect(html).not.toContain('data-tip-open');
  expect(html).toContain(
    '<button type="button" aria-label="Qué es Pagos vencidos"',
  );
  const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
  expect(describedBy).toBeTruthy();
  expect(html).toMatch(
    new RegExp(`role="tooltip" id="${describedBy}"[^>]*hidden=""`),
  );
  expect(html).toContain('Pagos a vendedores que ya pasaron su fecha límite.');
  expect(html).not.toContain('<a ');
});
