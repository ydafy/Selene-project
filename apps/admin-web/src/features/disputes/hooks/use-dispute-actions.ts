import { useState, useCallback, useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase';
import { invokeEdge } from '@/shared/lib/edge-client';
import { ADMIN_ATTENTION_COUNTS_KEY } from '@/shared/lib/admin-attention-key';
import { useAuthStore } from '@/shared/store/use-auth-store';
import { toast } from 'sonner';

// --- HOOK 1: GESTIÓN DE BLOQUEO (SOFT LOCK) ---
export const useDisputeLock = () => {
  const { user } = useAuthStore();
  const adminIdRef = useRef<string | null>(null);
  const [lockStatus, setLockStatus] = useState({
    isLockedByOther: false,
    lockerName: null as string | null,
  });
  const [isLocking, setIsLocking] = useState(false);

  const acquireLock = useCallback(
    async (disputeId: string): Promise<boolean> => {
      if (!user?.id || !disputeId) return false;
      setIsLocking(true);
      try {
        const { data, error } = await supabase.rpc('fn_lock_dispute', {
          p_dispute_id: disputeId,
          p_admin_id: user.id,
        });
        if (error) throw error;
        const result = data[0];

        if (result.success) {
          adminIdRef.current = user.id;
          setLockStatus({ isLockedByOther: false, lockerName: null });
          return true;
        } else {
          setLockStatus({
            isLockedByOther: true,
            lockerName: result.locker_name,
          });
          toast.warning(`Caso en revisión por ${result.locker_name}`);
          return false;
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        console.error('Error lock:', message);
        return false;
      } finally {
        setIsLocking(false);
      }
    },
    [user],
  );

  const releaseLock = useCallback(async (disputeId: string) => {
    if (!adminIdRef.current || !disputeId) return;
    try {
      await supabase.rpc('fn_unlock_dispute', {
        p_dispute_id: disputeId,
        p_admin_id: adminIdRef.current,
      });
      setLockStatus({ isLockedByOther: false, lockerName: null });
      adminIdRef.current = null;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error('Error unlock:', message);
    }
  }, []);

  return { acquireLock, releaseLock, lockStatus, isLocking };
};

// --- HOOK 2: ACCIONES DE RESOLUCIÓN ---
export const useDisputeActions = (disputeId: string) => {
  const queryClient = useQueryClient();

  const resolveDispute = useMutation({
    mutationFn: async (params: {
      verdict: 'seller' | 'buyer' | 'insurance';
      adminNote: string;
    }) => {
      return invokeEdge('resolve-dispute', {
        disputeId,
        verdict: params.verdict,
        adminNote: params.adminNote,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['dispute-detail', disputeId],
      });
      queryClient.invalidateQueries({ queryKey: ['admin-disputes'] });
      queryClient.invalidateQueries({ queryKey: ADMIN_ATTENTION_COUNTS_KEY });
      toast.success('Veredicto emitido con éxito.');
    },
    onError: (error: Error) => {
      toast.error(`Error al resolver: ${error.message}`);
    },
  });

  return {
    resolveDispute: resolveDispute.mutateAsync,
    isLoading: resolveDispute.isPending,
  };
};
