import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase';
import { HIDDEN_AUDIT_ACTIONS } from '../components/audit-actions';

/** The home shows only the latest few actions, side by side (L21, L22). */
const RECENT_ACTIONS = 4;

export const useAuditLogs = () => {
  return useQuery({
    queryKey: ['admin-audit-logs'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('admin_audit_logs')
        .select(
          `
          id, action_type, details, created_at, admin_id,
          admin:profiles(username, avatar_url)
        `,
        )
        // Filter before the limit so hidden rows never take a place in the feed.
        .not('action_type', 'in', `(${HIDDEN_AUDIT_ACTIONS.join(',')})`)
        .order('created_at', { ascending: false })
        .limit(RECENT_ACTIONS);

      if (error) throw error;
      return data;
    },
    refetchInterval: 60000, // Refrescar cada minuto
  });
};
