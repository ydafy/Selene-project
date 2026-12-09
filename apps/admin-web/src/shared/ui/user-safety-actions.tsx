import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Ban, RefreshCcw, UserX, Lock } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuthStore } from '../store/use-auth-store';
import { toast } from 'sonner';
import { InputModal } from './input-modal';
import type { AccountStatus } from '@selene/types';
import { getAccountStatusActions } from '../lib/account-status-actions';
import { isClosedAccount } from '../lib/account-status';
import { ADMIN_ATTENTION_COUNTS_KEY } from '../lib/admin-attention-key';

interface Props {
  user: {
    id: string;
    /** Needed to recognize a closed account (see isClosedAccount). */
    username: string | null;
    status: AccountStatus;
    is_verified_seller: boolean | null;
  };
  onUpdate: () => void;
}

export const UserSafetyActions = ({ user, onUpdate }: Props) => {
  const { user: admin } = useAuthStore();
  const queryClient = useQueryClient();
  const [loading, setLoading] = useState(false);
  const actions = getAccountStatusActions(user.status, user.id === admin?.id);
  const closed = isClosedAccount({
    status: user.status,
    username: user.username,
  });

  // ESTADO PARA EL MODAL
  const [modalConfig, setModalConfig] = useState<{
    isOpen: boolean;
    status?: 'active' | 'suspended' | 'banned';
  }>({ isOpen: false });

  const toggleVerified = async () => {
    setLoading(true);
    const nextValue = !user.is_verified_seller;
    const { error } = await supabase.rpc('fn_admin_toggle_verified_seller', {
      p_target_user_id: user.id,
      p_is_verified: nextValue,
    });
    if (error) toast.error(error.message);
    else {
      toast.success(nextValue ? 'Vendedor verificado' : 'Sello removido');
      onUpdate();
    }
    setLoading(false);
  };

  // 1. Esta función ahora solo abre el modal
  const handleOpenModal = (newStatus: 'active' | 'suspended' | 'banned') => {
    setModalConfig({ isOpen: true, status: newStatus });
  };

  // 2. Esta función ejecuta la RPC cuando el usuario confirma en el modal
  const handleConfirmStatusChange = async (reason: string) => {
    if (!modalConfig.status) return;

    setLoading(true);
    const { error } = await supabase.rpc('fn_admin_update_user_status', {
      p_target_user_id: user.id,
      p_new_status: modalConfig.status,
      p_reason: reason,
    });

    if (error) {
      toast.error(error.message);
    } else {
      toast.success(`Usuario marcado como ${modalConfig.status}`);
      // A status change hides or restores the user's products, which moves
      // the home queue counts (#912).
      void queryClient.invalidateQueries({
        queryKey: ADMIN_ATTENTION_COUNTS_KEY,
      });
      onUpdate();
      setModalConfig({ isOpen: false });
    }
    setLoading(false);
  };

  if (closed) {
    return (
      <div className="flex items-center gap-2 border-l border-white/10 pl-4 ml-4">
        <span
          role="img"
          aria-label="Cuenta eliminada (sin acciones)"
          title="Cuenta eliminada (sin acciones)"
          className="p-2 rounded-lg bg-white/5 text-blue-light opacity-70"
        >
          <Lock size={18} />
        </span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 border-l border-white/10 pl-4 ml-4">
      <button
        onClick={toggleVerified}
        disabled={loading}
        title={
          user.is_verified_seller
            ? 'Remover Sello de Verificación VIP'
            : 'Otorgar Sello de Verificación VIP'
        }
        className={`p-2 rounded-lg transition-all outline-none focus:ring-2 focus:ring-lion/50 cursor-pointer disabled:opacity-50 ${
          user.is_verified_seller
            ? 'bg-blue-500/20 text-blue-400 hover:bg-blue-500/30'
            : 'bg-white/5 text-blue-light hover:bg-blue-500/20 hover:text-blue-400'
        }`}
      >
        <ShieldCheck size={18} />
      </button>

      {/* 2. ACCIONES DE ESTADO: solo las permitidas por el ciclo de vida de la cuenta */}
      {actions.includes('suspend') && (
        <button
          onClick={() => handleOpenModal('suspended')}
          disabled={loading}
          title="Suspender Usuario"
          className="p-2 rounded-lg bg-white/5 text-blue-light hover:bg-fire/20 hover:text-fire transition-all outline-none focus:ring-2 focus:ring-lion/50"
        >
          <UserX size={18} />
        </button>
      )}

      {actions.includes('reactivate') && (
        <button
          onClick={() => handleOpenModal('active')}
          disabled={loading}
          title="Reactivar Usuario e Inventario"
          className="p-2 rounded-lg bg-forest/20 text-forest hover:bg-forest/30 transition-all outline-none focus:ring-2 focus:ring-lion/50"
        >
          <RefreshCcw size={18} />
        </button>
      )}

      {actions.includes('ban') && (
        <button
          onClick={() => handleOpenModal('banned')}
          disabled={loading}
          title="Banear Permanentemente"
          className="p-2 rounded-lg bg-white/5 text-blue-light hover:bg-fire hover:text-night transition-all outline-none focus:ring-2 focus:ring-lion/50"
        >
          <Ban size={18} />
        </button>
      )}

      {/* 3. ESTADO FINAL: una cuenta baneada no admite cambios de estado */}
      {user.status === 'banned' && (
        <span
          role="img"
          aria-label="Cuenta baneada (estado final)"
          title="Cuenta baneada (estado final)"
          className="p-2 rounded-lg bg-fire/20 text-fire opacity-70"
        >
          <Lock size={18} />
        </span>
      )}

      {/* 4. EL MODAL (Se queda igual, ahora sí recibirá el status correcto) */}
      <InputModal
        isOpen={modalConfig.isOpen}
        onClose={() => setModalConfig({ isOpen: false })}
        onConfirm={handleConfirmStatusChange}
        isLoading={loading}
        title={
          modalConfig.status === 'active'
            ? 'Reactivar Cuenta'
            : modalConfig.status === 'banned'
              ? 'Banear Usuario'
              : 'Suspender Usuario'
        }
        description={
          modalConfig.status === 'active'
            ? 'Explica por qué estás devolviendo el acceso a este usuario. Sus publicaciones que estaban activas antes de la suspensión vuelven a su estado previo; las demás siguen ocultas hasta revisarlas.'
            : `Explica por qué estás cambiando el estado a ${modalConfig.status}.`
        }
        placeholder="Escribe el motivo aquí..."
        confirmLabel="Confirmar Cambio"
      />
    </div>
  );
};
