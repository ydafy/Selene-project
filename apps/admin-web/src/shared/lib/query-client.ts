import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { reportQueryError } from './query-error-reporting';
import { captureError } from './sentry';

export const queryClient = new QueryClient({
  // Screens keep their own onError for the toast; these only report to Sentry.
  queryCache: new QueryCache({
    onError: (error, query) =>
      reportQueryError(error, query.queryKey, captureError),
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) =>
      reportQueryError(error, mutation.options.mutationKey, captureError),
  }),
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutos de caché
      retry: 1,
    },
  },
});
