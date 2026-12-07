import { createHash } from 'node:crypto';
// Each remote step has a stable, distinct key across retries and process restarts.
export function stepKey(operationId, phase) {
  const hex = createHash('sha256')
    .update(`${operationId}:${phase}`)
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
