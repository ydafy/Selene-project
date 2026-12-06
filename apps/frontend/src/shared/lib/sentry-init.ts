// Side-effect module. `src/app/_layout.tsx` imports it first, so Sentry is on
// before the layout's other imports run and an error while they load is reported.
import { initSentry } from './sentry';

initSentry();
