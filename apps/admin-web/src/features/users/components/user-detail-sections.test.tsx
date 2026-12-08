import { expect, it, mock } from 'bun:test';

// The inventory imports SecureImage, which builds the Supabase client: mock it
// in a child process so the mock stays out of the shared Bun module cache.
if (process.env.USER_DETAIL_SECTIONS_CHILD !== '1') {
  it('checks the user detail sections in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, USER_DETAIL_SECTIONS_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  mock.module('@/shared/lib/supabase', () => ({ supabase: {} }));
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { InventoryTable } = await import('./inventory-table');
  const { UserReviewsList } = await import('./user-reviews-list');
  const { UserAddressesList } = await import('./user-addresses-list');
  const { UserAdminHistory } = await import('./user-admin-history');
  const { StripeAccountCard } = await import('./stripe-account-card');

  const failed = { ok: false } as const;
  const ok = <T,>(data: T) => ({ ok: true, data }) as const;
  const ERROR = 'No se pudo cargar esta sección.';

  const product = {
    id: 'product-1',
    name: 'RTX 3080',
    images: [],
    price_cents: 1250000,
    status: 'verified' as const,
    created_at: '2026-11-01T10:00:00.000Z',
  };
  const review = {
    id: 'review-1',
    rating: 4,
    comment: 'Llegó perfecto',
    created_at: '2026-11-02T10:00:00.000Z',
    reviewer: { username: 'compradora' },
  };
  const address = {
    id: 'address-1',
    label: 'Casa',
    is_default: true,
    street_line1: 'Av. Reforma 1',
    street_line2: null,
    district: 'Centro',
    city: 'CDMX',
    state: 'CDMX',
    country: 'MX',
    zip_code: '06000',
    phone: '5512345678',
  };
  const log = {
    id: 'log-1',
    action_type: 'USER_STATUS_UPDATE',
    created_at: '2026-11-03T10:00:00.000Z',
    admin: { username: 'admin_ana' },
  };
  const note = {
    id: 'note-1',
    content: 'Vendedor con historial limpio',
    created_at: '2026-11-04T10:00:00.000Z',
    admin: { username: 'admin_ana' },
  };

  it('counts every product of the seller in the inventory header', () => {
    const html = renderToStaticMarkup(
      <InventoryTable products={ok({ rows: [product], total: 57 })} />,
    );
    expect(html).toContain('RTX 3080');
    expect(html).toContain('1 de 57 publicados');
  });

  it('shows the inventory error instead of an empty inventory', () => {
    const html = renderToStaticMarkup(<InventoryTable products={failed} />);
    expect(html).toContain('Inventario Reciente');
    expect(html).toContain(ERROR);
    expect(html).not.toContain('publicados');
    expect(html).not.toContain('no tiene productos');
  });

  it('shows the review total and the profile average', () => {
    const html = renderToStaticMarkup(
      <UserReviewsList
        reviews={ok({ rows: [review], total: 31 })}
        avgRating={ok(4.3)}
      />,
    );
    expect(html).toContain('31 comentarios totales');
    expect(html).toContain('4.3');
    expect(html).toContain('Llegó perfecto');
    expect(html).toContain('@compradora');
  });

  it('shows the reviews error instead of "no reviews"', () => {
    const html = renderToStaticMarkup(
      <UserReviewsList reviews={failed} avgRating={ok(4.3)} />,
    );
    expect(html).toContain(ERROR);
    expect(html).not.toContain('comentarios totales');
    expect(html).not.toContain('aún no ha recibido');
  });

  it('never shows a failed average as 0.0', () => {
    const html = renderToStaticMarkup(
      <UserReviewsList
        reviews={ok({ rows: [review], total: 1 })}
        avgRating={failed}
      />,
    );
    expect(html).not.toContain('0.0');
    expect(html).toContain('—');
  });

  it('lists the addresses with their phone', () => {
    const html = renderToStaticMarkup(
      <UserAddressesList addresses={ok([address])} />,
    );
    expect(html).toContain('Av. Reforma 1');
    expect(html).toContain('CP 06000');
    expect(html).toContain('5512345678');
    expect(html).toContain('Principal');
  });

  it('shows the addresses error instead of "no addresses"', () => {
    const html = renderToStaticMarkup(<UserAddressesList addresses={failed} />);
    expect(html).toContain(ERROR);
    expect(html).not.toContain('No hay direcciones');
  });

  it('lists the audit log and the internal notes', () => {
    const html = renderToStaticMarkup(
      <UserAdminHistory logs={ok([log])} notes={ok([note])} />,
    );
    expect(html).toContain('admin_ana');
    expect(html).toContain('cambió el estatus de la cuenta');
    expect(html).toContain('Vendedor con historial limpio');
  });

  it('shows each failed history section on its own', () => {
    const logsFailed = renderToStaticMarkup(
      <UserAdminHistory logs={failed} notes={ok([note])} />,
    );
    expect(logsFailed).toContain(ERROR);
    expect(logsFailed).not.toContain('Sin registro de acciones');
    expect(logsFailed).toContain('Vendedor con historial limpio');

    const notesFailed = renderToStaticMarkup(
      <UserAdminHistory logs={ok([log])} notes={failed} />,
    );
    expect(notesFailed).toContain(ERROR);
    expect(notesFailed).not.toContain('No hay notas internas');
    expect(notesFailed).toContain('cambió el estatus de la cuenta');
  });

  const account = (over: Record<string, unknown> = {}) =>
    ok({
      hasStripeAccount: true,
      stripeOnboardingStatus: 'complete' as const,
      phoneNumber: '5512345678',
      lastSignInAt: null,
      ...over,
    });

  it('shows the Stripe onboarding status without an account id or copy button', () => {
    const html = renderToStaticMarkup(
      <StripeAccountCard account={account()} />,
    );
    expect(html).toContain('Cuenta de Stripe');
    expect(html).toContain('Lista para cobrar');
    expect(html).not.toContain('acct_');
    expect(html).not.toContain('Copiar');
  });

  it('labels a pending and a rejected onboarding', () => {
    expect(
      renderToStaticMarkup(
        <StripeAccountCard
          account={account({ stripeOnboardingStatus: 'pending' })}
        />,
      ),
    ).toContain('Pendiente');
    expect(
      renderToStaticMarkup(
        <StripeAccountCard
          account={account({ stripeOnboardingStatus: 'rejected' })}
        />,
      ),
    ).toContain('Rechazado');
  });

  it('hides the card for a user who never started Stripe onboarding', () => {
    const html = renderToStaticMarkup(
      <StripeAccountCard account={account({ hasStripeAccount: false })} />,
    );
    expect(html).toBe('');
  });

  it('shows the Stripe card error when the account read fails', () => {
    const html = renderToStaticMarkup(<StripeAccountCard account={failed} />);
    expect(html).toContain('Cuenta de Stripe');
    expect(html).toContain(ERROR);
  });
}
