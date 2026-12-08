import type { Enums } from '@selene/types';
import type { Section } from '../logic/section';
import { SectionError } from './section-error';

interface Props {
  account: Section<{
    hasStripeAccount: boolean;
    stripeOnboardingStatus: Enums<'stripe_onboarding_status'> | null;
  }>;
}

const Title = () => (
  <span className="text-sm font-medium text-blue-light">Cuenta de Stripe</span>
);

/** The seller's Stripe onboarding status. The account id stays off screen (S5). */
export const StripeAccountCard = ({ account }: Props) => {
  if (!account.ok)
    return (
      <div className="bg-state-gray border border-white/5 rounded-2xl p-5 space-y-3">
        <Title />
        <SectionError />
      </div>
    );
  const { hasStripeAccount, stripeOnboardingStatus } = account.data;
  if (!hasStripeAccount) return null;
  return (
    <div className="bg-state-gray border border-white/5 rounded-2xl p-5 space-y-3">
      <div className="flex items-center gap-3">
        <Title />
        <span
          className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
            stripeOnboardingStatus === 'complete'
              ? 'bg-forest/10 text-forest'
              : stripeOnboardingStatus === 'rejected'
                ? 'bg-fire/10 text-fire'
                : 'bg-sand/10 text-sand-dark'
          }`}
        >
          {stripeOnboardingStatus === 'complete'
            ? 'Lista para cobrar'
            : stripeOnboardingStatus === 'rejected'
              ? 'Rechazado'
              : 'Pendiente'}
        </span>
      </div>
    </div>
  );
};
