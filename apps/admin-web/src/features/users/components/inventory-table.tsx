import { useMemo } from 'react';
import { Package } from 'lucide-react';
import { StatusBadge } from '@/shared/ui/status-badge';
import { DataTable, type ColumnDef } from '@/shared/ui/data-table';
import { SecureImage } from '@/shared/ui/secure-image';
import { centsToMoney } from '@/shared/utils/cents-to-money';
import { formatCurrency } from '@/shared/utils/format-currency';
import type { StatusType } from '@/shared/ui/status-badge';
import type { Product } from '@selene/types';
import type { Section } from '../logic/section';
import { SectionError } from './section-error';

type InventoryProduct = Pick<
  Product,
  'id' | 'name' | 'images' | 'price_cents' | 'status' | 'created_at'
>;

interface Props {
  /** The newest 20 products and the seller's total count. */
  products: Section<{ rows: InventoryProduct[]; total: number }>;
}

const Title = () => (
  <h3 className="font-bold text-platinum flex items-center gap-2">
    <Package size={18} className="text-lion" /> Inventario Reciente
  </h3>
);

export const InventoryTable = ({ products }: Props) => {
  const columns: ColumnDef<InventoryProduct>[] = useMemo(
    () => [
      {
        accessorKey: 'name',
        header: 'Producto',
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <SecureImage
              path={row.original.images?.[0] ?? ''}
              alt={row.original.name}
              className="w-10 h-10 rounded-lg object-cover bg-night border border-white/5"
            />
            <p className="text-sm font-medium text-platinum truncate max-w-[200px]">
              {row.original.name}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'price_cents',
        header: 'Precio',
        cell: ({ getValue }) => {
          const priceCents = getValue() as number;
          return (
            <span className="text-sm text-platinum">
              {formatCurrency(centsToMoney(priceCents))}
            </span>
          );
        },
      },
      {
        accessorKey: 'status',
        header: 'Estatus',
        cell: ({ getValue }) => (
          <StatusBadge status={getValue() as StatusType} />
        ),
      },
      {
        accessorKey: 'created_at',
        header: 'Fecha',
        cell: ({ getValue }) => {
          const date = getValue() as string;
          return (
            <span className="text-xs text-blue-light">
              {new Date(date).toLocaleDateString()}
            </span>
          );
        },
      },
    ],
    [],
  );

  if (!products.ok)
    return (
      <div className="bg-state-gray rounded-2xl border border-white/5 p-6">
        <Title />
        <SectionError />
      </div>
    );

  const { rows, total } = products.data;
  return (
    <DataTable<InventoryProduct>
      columns={columns}
      data={rows}
      header={
        <>
          <Title />
          <span className="text-xs text-blue-light">
            {rows.length} de {total} publicados
          </span>
        </>
      }
      emptyMessage="Este usuario no tiene productos registrados."
    />
  );
};
