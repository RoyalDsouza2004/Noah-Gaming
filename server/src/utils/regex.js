/**
 * Escapes special RegExp metacharacters and bounds length to prevent ReDoS attacks.
 */
export function escapeRegex(input, maxLength = 100) {
  if (!input || typeof input !== 'string') return '';
  return input.trim().slice(0, maxLength).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
