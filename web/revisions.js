export const activeRevision = (card) => card?.revisions?.find((revision) => revision.id === card.revisionId) || card?.revisions?.at(-1);
export const activeApproval = (frame) => frame?.approvals?.find((approval) => approval.id === frame.approvalId);
// A chat can approve when the person allowed that on the board. It is never shown as the person's own approval.
export const approvedLabel = (approval) => approval?.by ? `Approved by ${approval.by.agent} on your instruction` : 'Approved';

export function safeURL(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return '';
  return url;
}
