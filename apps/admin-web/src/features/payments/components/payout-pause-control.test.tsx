import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatTime } from '@/shared/utils/format-date';
import { PayoutPausePanel } from './payout-pause-control';

const noop = async () => undefined;
const render = (props: Partial<Parameters<typeof PayoutPausePanel>[0]>) =>
  renderToStaticMarkup(
    <PayoutPausePanel
      state={undefined}
      isLoading={false}
      isError={false}
      isSaving={false}
      onPause={noop}
      onResume={noop}
      {...props}
    />,
  );

describe('PayoutPausePanel (#777, S7)', () => {
  it('shows that payouts run and offers to pause them', () => {
    const html = render({
      state: {
        paused: false,
        reason: null,
        pausedAt: null,
        pausedByUsername: null,
      },
    });
    expect(html).toContain('Pagos a vendedores activos');
    expect(html).toContain('Pausar pagos');
    expect(html).not.toContain('Reanudar pagos');
    expect(html).not.toContain('<textarea');
  });

  it('shows the pause with its reason, author and date, and offers to resume', () => {
    const pausedAt = '2026-12-08T12:00:00.000Z';
    const html = render({
      state: {
        paused: true,
        reason: 'Revisión de fraude',
        pausedAt,
        pausedByUsername: 'ana',
      },
    });
    expect(html).toContain('Pagos a vendedores pausados');
    expect(html).toContain('Revisión de fraude');
    expect(html).toContain('@ana');
    // The local date and time of the same instant, so the test holds in any
    // time zone (UTC+14 shows 09/12/2026).
    expect(html).toContain(`@ana · ${formatTime(pausedAt)}`);
    expect(html).toContain('Reanudar pagos');
    expect(html).not.toContain('Pausar pagos');
    expect(html).toContain('role="alert"');
  });

  it('says the state is loading', () => {
    expect(render({ isLoading: true })).toContain(
      'Consultando la pausa de pagos...',
    );
  });

  it('says the state could not be read and that payouts stay stopped', () => {
    const html = render({ isError: true });
    expect(html).toContain('No se pudo leer la pausa de pagos.');
    expect(html).not.toContain('Pausar pagos');
    expect(html).not.toContain('Reanudar pagos');
  });

  it('keeps showing a known pause and its resume button when a later read fails', () => {
    const html = render({
      isError: true,
      state: {
        paused: true,
        reason: 'Revisión de fraude',
        pausedAt: '2026-12-08T12:00:00.000Z',
        pausedByUsername: 'ana',
      },
    });
    expect(html).toContain('Pagos a vendedores pausados');
    expect(html).toContain('Reanudar pagos');
    expect(html).toContain(
      'No se pudo actualizar el estado; se muestra la última lectura.',
    );
    expect(html).not.toContain('No se pudo leer la pausa de pagos.');
  });

  it('disables the action while a change is saving', () => {
    const html = render({
      isSaving: true,
      state: {
        paused: false,
        reason: null,
        pausedAt: null,
        pausedByUsername: null,
      },
    });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Pausar pagos<\/button>/);
  });
});
