import { approvedLabel } from './revisions.js';

function dimension(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function position(value, fallback) {
  return value != null && Number.isFinite(Number(value)) ? Number(value) : fallback;
}

function cardRevision(card) {
  const revisions = Array.isArray(card.revisions) ? card.revisions : [];
  return revisions.find((revision) => revision.id === card.revisionId) || revisions.at(-1) || card.revision;
}

function canvasMarkup(cards, pick, accepted, { preview, esc }) {
  if (!cards.length) return '<span class="sb-production-canvas is-empty" aria-hidden="true">No cards yet</span>';

  const boxes = cards.map((card, index) => {
    const note = card.kind === 'note';
    return {
      card, note,
      x: position(card.x, (index % 3) * 295),
      y: position(card.y, Math.floor(index / 3) * 225),
      w: dimension(card.w, note ? 225 : 275),
      h: note ? Math.max(136, dimension(card.h, 153)) : dimension(card.h, 155) + 52,
    };
  });
  const bounds = boxes.reduce((result, { x, y, w, h }) => ({
    left: Math.min(result.left, x), top: Math.min(result.top, y),
    right: Math.max(result.right, x + w), bottom: Math.max(result.bottom, y + h),
  }), { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const percent = (value, total) => `${100 * value / total}%`;
  const tiles = boxes.map(({ card, note, x, y, w, h }) => {
    const revision = cardRevision(card);
    const marked = pick === card.id || (accepted?.cardId === card.id && accepted.revisionId === revision?.id);
    const geometry = `left:${percent(x - bounds.left, width)};top:${percent(y - bounds.top, height)};width:${percent(w, width)};height:${percent(h, height)}`;
    const title = card.caption || (note ? 'Note' : revision?.title || 'Draft');
    const content = note
      ? `<span class="sb-production-note-title">${esc(title)}</span><span class="sb-production-note-text">${esc(card.text)}</span>`
      : preview(revision, { label: title, fallback: 'Draft' });
    return `<span class="sb-production-tile${note ? ' is-note' : ''}${marked ? ' is-marked' : ''}" style="${geometry}" title="${esc(title)}">${content}</span>`;
  }).join('');

  return `<span class="sb-production-canvas" aria-hidden="true"><span class="sb-production-map" style="--sb-map-ratio:${width / height}">${tiles}</span></span>`;
}

function approvalsMarkup(approvals, accepted, stage, { preview, esc, stale }) {
  if (!approvals.length) return '';
  const entries = [...approvals].reverse().map((entry) => {
    const revision = entry.snapshot?.revision;
    const title = entry.snapshot?.caption || revision?.title || 'Approval';
    const status = revision && stale(entry) ? 'Needs review' : entry === accepted && !entry.by ? 'Pinned' : approvedLabel(entry);
    return `<button type="button" class="sb-production-approval${entry === accepted ? ' is-pinned' : ''}" data-sb-action="inspect-history" data-sb-value="${esc(`${stage}:${entry.id}`)}" title="${esc(`Inspect ${title} (${status})`)}" aria-label="${esc(`Inspect ${title} (${status})`)}">${preview(revision, { fallback: 'Approval' })}<span class="sb-production-approval-copy"><strong>${esc(title)}</strong><small>${esc(status)}</small></span></button>`;
  }).join('');
  return `<div class="sb-production-decisions"><span>Approvals</span><div class="sb-production-approvals">${entries}</div></div>`;
}

export function historyMarkup({ board, stages, labels, locked, stale, preview, esc }) {
  const options = { preview, esc, stale };
  const rows = stages.map((stage, index) => {
    const frame = board.frames?.[stage];
    const cards = Array.isArray(frame?.cards) ? frame.cards.filter(Boolean) : [];
    const approvals = Array.isArray(frame?.approvals) ? frame.approvals.filter((entry) => entry?.id) : [];
    const accepted = approvals.find((entry) => entry.id === frame?.approvalId);
    const active = board.stage === stage;
    const off = locked(stage);
    const previous = labels[stages[index - 1]];
    const needsReview = accepted?.snapshot?.revision && stale(accepted);
    const status = off ? (previous ? `Waiting for ${previous}` : 'Locked')
      : needsReview ? 'Needs review' : accepted ? approvedLabel(accepted) : frame?.pick ? 'Ready to review'
        : cards.some((card) => card.kind !== 'note') ? 'Working' : 'Draft';
    const statusClass = needsReview ? ' is-stale' : accepted ? ' is-approved' : active ? ' is-current' : '';
    const step = String(index + 1).padStart(2, '0');
    return `<li class="sb-production-stage${off ? ' is-locked' : ''}"><span class="sb-production-step" aria-hidden="true">${step}</span><div class="sb-production-frame"><button type="button" class="sb-stagecard${active ? ' is-active' : ''}" data-sb-action="stage" data-sb-value="${esc(stage)}"${active ? ' aria-current="step"' : ''}${off ? ' disabled' : ''}><span class="sb-production-label"><strong>${esc(labels[stage] || stage)}</strong><span class="sb-stagecard-status${statusClass}">${esc(status)}</span></span>${canvasMarkup(cards, frame?.pick, accepted, options)}</button>${approvalsMarkup(approvals, accepted, stage, options)}</div></li>`;
  }).join('');

  return `<ol class="sb-production-history" aria-label="Production history">${rows}</ol>`;
}
