export const activeRevision = (card) => card?.revisions?.find((revision) => revision.id === card.revisionId) || card?.revisions?.at(-1);
export {pickRecord, pickLabel} from './picks.js';

export function safeURL(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return '';
  return url;
}
