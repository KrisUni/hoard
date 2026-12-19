// Revision timeline (Canvas 1.20): the history of one card, read from the board document only.
// Each row is a revision with who made it, which revision it came from, its lane, what changed and exactly which
// approval it holds. An alternative also shows the revisions of the card it branched from, up to the branch point.
// Nothing here writes to the board: restoring adds a new draft revision (see restoredRevision) and never edits
// earlier revisions or approvals.

import { branchOf, laneLabel, laneOf, MAIN } from './alternatives.js';

const activeApproval = (frame) => (frame?.approvals || []).find((approval) => approval.id === frame.approvalId) || null;
const revisionsOf = (card) => (Array.isArray(card?.revisions) ? card.revisions : []).filter((r) => r && r.id);
const findCard = (frame, id) => (frame?.cards || []).find((card) => card.id === id && card.kind !== 'note') || null;

export const versionOf = (card, revisionId) => revisionsOf(card).findIndex((r) => r.id === revisionId) + 1;
// The file a revision shows: its fingerprint when known, else its source digest, else its address.
const fileOf = (r) => r?.sha256 || r?.asset?.digest || r?.asset?.sha256 || r?.url || r?.preview || '';

// The revision a revision came from on the same card: its recorded parent, else the one before it (older boards).
export function parentOf(card, revision) {
  const list = revisionsOf(card);
  if (revision?.parent) return list.find((r) => r.id === revision.parent) || null;
  const i = list.indexOf(revision);
  return i > 0 && !revision.branchedFrom && !revision.copiedFrom ? list[i - 1] : null;
}

// Which approval a revision of a card holds: the active one, an earlier one, or none.
export function approvalState(frame, card, revisionId) {
  const active = activeApproval(frame);
  if (active?.cardId === card.id && active.revisionId === revisionId) return 'approved';
  return (frame?.approvals || []).some((a) => a.cardId === card.id && a.revisionId === revisionId) ? 'earlier' : '';
}

// The first card of an alternative chain: follow alternativeOf while the source is still on the phase.
export function rootOf(frame, card) {
  const seen = new Set();
  let current = card;
  while (current?.alternativeOf && !seen.has(current.id)) {
    seen.add(current.id);
    const source = findCard(frame, current.alternativeOf);
    if (!source) break;
    current = source;
  }
  return current;
}

// The same object in the other lanes of the phase (alternatives of one source, in any direction).
export function relatedCards(frame, card) {
  const root = rootOf(frame, card);
  return (frame?.cards || []).filter((item) => item.kind !== 'note' && item !== card && rootOf(frame, item) === root);
}

const caption = (card) => card?.caption || 'Untitled';

// Words for what a revision changed, compared with the revision it came from.
export function changesOf(frame, card, revision, { summarize = () => '' } = {}) {
  const out = [];
  const origin = revision.branchedFrom || revision.copiedFrom;
  if (origin) {
    const source = findCard(frame, origin.cardId);
    const v = source ? versionOf(source, origin.revisionId) : 0;
    out.push(`${revision.branchedFrom ? 'Alternative of' : 'Duplicate of'} ${source ? caption(source) : 'a removed card'}${v ? ` v${v}` : ''}`);
  }
  if (revision.restoredRevision) {
    const v = versionOf(card, revision.restoredRevision);
    out.push(v ? `Restored from v${v}` : 'Restored from an approval snapshot');
  }
  const parent = parentOf(card, revision);
  if (revision.spatial3d) out.push(`3D review${summarize(revision.spatial3d) ? ` · ${summarize(revision.spatial3d)}` : ''}`);
  else if (parent?.spatial3d) out.push('3D review cleared');
  if (parent && fileOf(parent) !== fileOf(revision)) out.push('New file');
  if (!parent && !origin && !revision.restoredRevision && revisionsOf(card)[0] === revision) out.push('First version');
  if (revision.earlier) out.push('Earlier brief');
  return out;
}

function row(frame, card, revision, { summarize, stale, ancestor = false, snapshot = null } = {}) {
  const lane = branchOf(frame, card);
  const approval = approvalState(frame, card, revision.id);
  const parent = parentOf(card, revision);
  return {
    key: `${card.id}:${revision.id}`, cardId: card.id, revisionId: revision.id, caption: caption(card),
    version: versionOf(card, revision.id), title: revision.title || caption(card), kind: revision.kind || 'Draft',
    created: revision.created || snapshot?.created || '', author: revision.jobId ? 'agent' : 'person', jobId: revision.jobId || '',
    lane: (frame?.branches?.length) ? laneLabel(frame, card) : '', laneLetter: lane?.letter || '',
    current: card.revisionId === revision.id, approval, stale: approval === 'approved' && !!stale?.(activeApproval(frame)),
    parentVersion: parent ? versionOf(card, parent.id) : 0,
    changes: changesOf(frame, card, revision, { summarize }), notes: revision.notes || '',
    ancestor, snapshotOnly: !!snapshot, revision,
  };
}

// Revisions of the source card that lead to a branch point: the branch revision and its parents, newest first.
function lineTo(card, revisionId) {
  const out = [], seen = new Set();
  let current = revisionsOf(card).find((r) => r.id === revisionId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    out.push(current);
    current = parentOf(card, current);
  }
  return out;
}

// Selective merges (1.21) a card took part in, newest first: { created, role: 'in' | 'out', other, laneName }.
export function mergesOf(frame, cardId) {
  return [...(frame?.merges || [])].reverse().flatMap((merge) => (merge.cards || []).flatMap((entry) =>
    entry.in === cardId ? [{ created: merge.created, role: 'in', other: entry.out, laneName: merge.laneName }]
      : entry.out === cardId ? [{ created: merge.created, role: 'out', other: entry.in, laneName: merge.laneName }] : []));
}

// The timeline of a card on its phase: { rows, related }. Rows are newest first: this card, then revisions kept only
// with an approval, then the ancestry of an alternative. `related` lists the same object in the other lanes.
export function cardTimeline(frame, card, { summarize = () => '', stale = () => false } = {}) {
  if (!card || card.kind === 'note') return { rows: [], related: [], merges: [], inMain: true };
  const options = { summarize, stale };
  const rows = [...revisionsOf(card)].reverse().map((revision) => row(frame, card, revision, options));
  // An approved revision no longer on the card survives in its approval snapshot.
  const kept = new Set(revisionsOf(card).map((r) => r.id));
  for (const approval of [...(frame?.approvals || [])].reverse()) {
    const revision = approval.snapshot?.revision;
    if (approval.cardId !== card.id || kept.has(approval.revisionId) || revision?.id !== approval.revisionId) continue;
    kept.add(revision.id);
    rows.push(row(frame, card, revision, { ...options, snapshot: approval }));
  }
  // Ancestry: an alternative started from a revision of another card, which may itself be an alternative.
  const seen = new Set([card.id]);
  let first = revisionsOf(card)[0];
  while (first?.branchedFrom && !seen.has(first.branchedFrom.cardId)) {
    const source = findCard(frame, first.branchedFrom.cardId);
    if (!source) break;
    seen.add(source.id);
    const line = lineTo(source, first.branchedFrom.revisionId);
    rows.push(...line.map((revision) => row(frame, source, revision, { ...options, ancestor: true })));
    first = line.at(-1);
  }
  const related = relatedCards(frame, card).map((item) => {
    const revision = revisionsOf(item).find((r) => r.id === item.revisionId) || revisionsOf(item).at(-1);
    return { cardId: item.id, caption: caption(item), lane: laneLabel(frame, item), inMain: laneOf(frame, item) === MAIN, revisionId: revision?.id || '',
      version: revision ? versionOf(item, revision.id) : 0, approval: revision ? approvalState(frame, item, revision.id) : '' };
  });
  const merges = mergesOf(frame, card.id).map((entry) => ({ ...entry, otherCaption: entry.other ? caption(findCard(frame, entry.other)) : '' }));
  return { rows, related, merges, inMain: laneOf(frame, card) === MAIN };
}

// A revision to restore as a new draft on `card`: a copy of the chosen one, on top of the current draft, without the
// agent job or branch origin of the original. The caller adds it with undo; approvals are never touched.
export function restoredDraft(card, revision, { id, stamp }) {
  const copy = structuredClone(revision);
  for (const key of ['jobId', 'earlier', 'branchedFrom', 'copiedFrom', 'restoredRevision', 'snapshot']) delete copy[key];
  const v = versionOf(card, revision.id);
  return { ...copy, id, created: stamp, parent: card.revisionId || revisionsOf(card).at(-1)?.id, restoredRevision: revision.id,
    notes: v ? `Restored from v${v}` : `Restored from ${revision.title || 'an earlier revision'}` };
}

const APPROVAL = { approved: 'Approved', earlier: 'Approved earlier' };

// Markup for the Details timeline. Helpers come from the storyboard so the look matches the rest of the dialog.
export function timelineMarkup(timeline, { esc, preview = () => '', button, dateLabel = (v) => v, thisCard }) {
  const { rows, related, merges = [], inMain = true } = timeline;
  if (!rows.length) return '';
  const meta = (r) => [r.author === 'agent' ? `Agent job${r.jobId ? ` ${r.jobId.slice(0, 8)}` : ''}` : 'You', r.lane,
    r.created ? dateLabel(r.created) : ''].filter(Boolean).join(' · ');
  const badge = (r) => r.approval ? `<span class="sb-tl-badge is-${r.approval}${r.stale ? ' is-stale' : ''}">${APPROVAL[r.approval]}${r.stale ? ' · needs review' : ''}</span>` : '';
  let branchNoted = false;
  const items = rows.map((r) => {
    const head = r.ancestor && !branchNoted ? `<p class="sb-tl-branch">Before the branch · ${esc(r.caption)}${r.lane ? ` (${esc(r.lane)})` : ''}</p>` : '';
    if (r.ancestor) branchNoted = true;
    const name = `${r.snapshotOnly ? 'Kept with approval' : `v${r.version}`} · ${esc(r.title)}`;
    const actions = [
      r.current && !r.ancestor ? '<span class="sb-tl-current">Current</span>' : '',
      !r.current && !r.ancestor && !r.snapshotOnly ? button('use-revision', 'Show this version', '', { value: `${r.cardId}:${r.revisionId}` }) : '',
      !r.current || r.ancestor ? button('restore-revision', 'Restore as new draft', '', { value: `${thisCard.id}:${r.cardId}:${r.revisionId}` }) : '',
    ].join('');
    return `${head}<div class="sb-history-item sb-tl-item${r.ancestor ? ' is-ancestor' : ''}${r.current && !r.ancestor ? ' is-current' : ''}" data-sb-timeline-row="${esc(r.key)}">
      <label class="sb-tl-pick" title="Choose two revisions to compare"><input type="checkbox" data-sb-timeline-pick value="${esc(r.key)}" aria-label="Compare ${esc(name.replace(/<[^>]*>/g, ''))}"></label>
      ${preview(r.revision)}<div class="sb-history-copy"><strong>${name}</strong>${badge(r)}<span>${esc(meta(r))}</span>${r.changes.length ? `<span class="sb-tl-change">${esc(r.changes.join(' · '))}</span>` : ''}${r.notes && !r.changes.includes(r.notes) ? `<span>${esc(r.notes)}</span>` : ''}</div>
      <div class="sb-tl-actions">${actions}</div></div>`;
  }).join('');
  const lanes = related.length ? `<p class="sb-tl-related">Also in ${related.map((item) => `${esc(item.lane || item.caption)} · v${item.version}${item.approval === 'approved' ? ' approved' : ''} ${button('timeline-lane', 'Compare', '', { css: 'sb-quiet', value: `${thisCard.id}:${item.cardId}:${item.revisionId}` })}${inMain && !item.inMain ? button('replace-main', 'Use in Main', '', { css: 'sb-quiet', value: item.cardId }) : ''}`).join(' ')}</p>` : '';
  const merged = merges.length ? `<ul class="sb-tl-merges">${merges.map((m) => `<li>${m.role === 'in'
    ? `Brought into Main${m.laneName ? ` from ${esc(m.laneName)}` : ''}${m.other ? `, replacing ${esc(m.otherCaption)}` : ''}`
    : `Moved aside${m.laneName ? ` to ${esc(m.laneName)}` : ''} when ${esc(m.otherCaption)} came into Main`}${m.created ? ` · ${esc(dateLabel(m.created))}` : ''}</li>`).join('')}</ul>` : '';
  return `<section class="sb-timeline" data-sb-timeline><div class="sb-tl-head"><h3>Revision timeline</h3>${button('timeline-compare', 'Compare selected', 'compare', { disabled: true })}</div>${lanes}${merged}${items}</section>`;
}
