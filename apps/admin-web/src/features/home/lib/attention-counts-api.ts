import {
  parseAttentionCounts,
  type QueueCount,
} from '../logic/attention-inbox';
import { invokeEdgeJson } from '@/shared/lib/edge-client';

export async function fetchAttentionCounts(): Promise<QueueCount[]> {
  return parseAttentionCounts(
    await invokeEdgeJson('get-admin-attention-counts', { method: 'GET' }),
  );
}
