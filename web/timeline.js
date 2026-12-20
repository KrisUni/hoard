// Revision timeline (Canvas 1.20): the history of one card, read from the board document only.
// Each row is a revision with who made it, which revision it came from, its lane, what changed and exactly which
// approval it holds. An alternative also shows the revisions of the card it branched from, up to the branch point.
// Nothing here writes to the board: restoring adds a new draft revision (see restoredRevision) and never edits
// earlier revisions or approvals.

import { branchOf, laneLabel, laneOf, MAIN, objectOf } from './alternatives.js';
import { appliedText } from './blender.js';
import { captureText } from './unreal.js';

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

// The same object in the other lanes of the phase (alternatives of one source, in any direction), also after the card
// they branched from was removed (objectOf).
export function relatedCards(frame, card) {
  const object = objectOf(frame, card);
  return (frame?.cards || []).filter((item) => item.kind !== 'note' && item !== card && objectOf(frame, item) === object);
}

const caption = (card) => card?.caption || 'Untitled';

// Words for what a revision changed, compared with the revision it came from.
export function changesOf(frame, card, revision, { summarize = () => '', applies = () => [] } = {}) {
  const out = [];
  const origin = revision.branchedFrom || revision.copiedFrom;
  if (origin) {
    const source = findCard(frame, origin.cardId);
    const v = source ? versionOf(source, origin.revisionId) : 0;
    out.push(`${revision.branchedFrom ? 'Alternative of' : 'Duplicate of'} ${source ? caption(source) : 'a removed card'}${v ? ` v${v}` : ''}`);
  }
  if (revision.restoredRevision) {
    // restoredFrom names the card and, for a kept snapshot, the approval it came from (20-D); older drafts infer it.
    const from = revision.restoredFrom || {};
    const source = from.cardId && from.cardId !== card.id ? findCard(frame, from.cardId) : card;
    const v = source ? versionOf(source, revision.restoredRevision) : 0;
    if (from.approvalId) out.push('Restored from an approval snapshot');
    else if (v) out.push(`Restored from ${source === card ? '' : `${caption(source)} `}v${v}`);
    else out.push(from.cardId ? 'Restored from a revision no longer on the board' : 'Restored from an approval snapshot');
  }
  const parent = parentOf(card, revision);
  if (revision.spatial3d) out.push(`3D review${summarize(revision.spatial3d) ? ` · ${summarize(revision.spatial3d)}` : ''}`);
  else if (parent?.spatial3d && !revision.blender) out.push('3D review cleared'); // a Blender export is a new file, not a cleared review
  if (parent && fileOf(parent) !== fileOf(revision)) out.push('New file');
  if (!parent && !origin && !revision.restoredRevision && revisionsOf(card)[0] === revision) out.push('First version');
  if (revision.unreal?.job) out.push(captureText(revision.unreal));
  if (revision.blender) out.push(`Sent from Blender${revision.blender.file ? ` · ${revision.blender.file.split(/[\\/]/).pop()}` : ''}`);
  const applied = revision.blender?.applied;
  if (applied?.revision) {
    const source = applied.card && applied.card !== card.id ? findCard(frame, applied.card) : null;
    out.push(appliedText(applied, { cardName: source ? caption(source) : '' }));
  }
  // A saved review applied in Blender later (1.23): derived from the drafts that report it, nothing stored here.
  if (revision.spatial3d) {
    for (const other of frame?.cards || []) {
      for (const later of revisionsOf(other)) {
        const note = later.blender?.applied;
        if (note?.revision === revision.id && (note.card || other.id) === card.id) {
          out.push(`Applied in Blender → ${other.id === card.id ? '' : `${caption(other)} `}v${versionOf(other, later.id)}`);
        }
      }
    }
  }
  // A plan that applied this review in Blender or Unreal (1.26), derived from the jobs.
  if (revision.spatial3d) out.push(...applies(card.id, revision.id));
  if (revision.earlier) out.push('Earlier brief');
  return out;
}

function row(frame, card, revision, { summarize, stale, applies, ancestor = false, snapshot = null } = {}) {
  const lane = branchOf(frame, card);
  const approval = snapshot ? (snapshot.id === frame?.approvalId ? 'approved' : 'earlier') : approvalState(frame, card, revision.id);
  const parent = parentOf(card, revision);
  return {
    // A revision kept only with an approval is keyed by that approval too: two snapshots of one revision stay distinct (20-B).
    key: `${card.id}:${revision.id}${snapshot ? `:${snapshot.id}` : ''}`, cardId: card.id, revisionId: revision.id, caption: caption(card),
    approvalId: snapshot?.id || '',
    version: versionOf(card, revision.id), title: revision.title || caption(card), kind: revision.kind || 'Draft',
    created: revision.created || snapshot?.created || '', author: revision.jobId ? 'agent' : 'person', jobId: revision.jobId || '',
    lane: (frame?.branches?.length) ? laneLabel(frame, card) : '', laneLetter: lane?.letter || '',
    current: card.revisionId === revision.id, approval, stale: approval === 'approved' && !!stale?.(activeApproval(frame)),
    parentVersion: parent ? versionOf(card, parent.id) : 0,
    changes: changesOf(frame, card, revision, { summarize, applies }), notes: revision.notes || '',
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
    entry.in === cardId ? [{ created: merge.created, role: 'in', revision: entry.inRevision, other: entry.out, otherRevision: entry.outRevision, laneName: merge.laneName, targetName: merge.targetName || 'Main' }]
      : entry.out === cardId ? [{ created: merge.created, role: 'out', revision: entry.outRevision, other: entry.in, otherRevision: entry.inRevision, laneName: merge.laneName, targetName: merge.targetName || 'Main' }] : []));
}

// The timeline of a card on its phase: { rows, related }. Rows are newest first: this card, then revisions kept only
// with an approval, then the ancestry of an alternative. `related` lists the same object in the other lanes.
export function cardTimeline(frame, card, { summarize = () => '', stale = () => false, applies = () => [] } = {}) {
  if (!card || card.kind === 'note') return { rows: [], related: [], merges: [], inMain: true };
  const options = { summarize, stale, applies };
  const rows = [...revisionsOf(card)].reverse().map((revision) => row(frame, card, revision, options));
  // An approved revision no longer on the card survives in its approval snapshot. Each approval keeps its own snapshot,
  // so each is its own row, keyed by approval (20-B).
  const onCard = new Set(revisionsOf(card).map((r) => r.id));
  for (const approval of [...(frame?.approvals || [])].reverse()) {
    const revision = approval.snapshot?.revision;
    if (approval.cardId !== card.id || onCard.has(approval.revisionId) || revision?.id !== approval.revisionId) continue;
    rows.push(row(frame, card, revision, { ...options, snapshot: approval }));
  }
  // Ancestry: an alternative started from a revision of another card, which may itself be an alternative. `lineage`
  // lists every branch point, so a removed card in between is skipped and the path to the original stays (19-B).
  const seen = new Set([card.id]);
  const pointsOf = (revision) => revision?.lineage || (revision?.branchedFrom ? [revision.branchedFrom] : []);
  let points = pointsOf(revisionsOf(card)[0]);
  for (let i = 0; i < points.length; i++) {
    const source = findCard(frame, points[i].cardId);
    if (!source || seen.has(source.id) || !revisionsOf(source).some((r) => r.id === points[i].revisionId)) continue;
    seen.add(source.id);
    const line = lineTo(source, points[i].revisionId);
    rows.push(...line.map((revision) => row(frame, source, revision, { ...options, ancestor: true })));
    points = pointsOf(line.at(-1));
    i = -1;
  }
  const related = relatedCards(frame, card).map((item) => {
    const revision = revisionsOf(item).find((r) => r.id === item.revisionId) || revisionsOf(item).at(-1);
    return { cardId: item.id, caption: caption(item), lane: laneLabel(frame, item), inMain: laneOf(frame, item) === MAIN, revisionId: revision?.id || '',
      version: revision ? versionOf(item, revision.id) : 0, approval: revision ? approvalState(frame, item, revision.id) : '' };
  });
  // Versions come from the revision ids stored with the merge, so the line stays right after renames and new revisions.
  const merges = mergesOf(frame, card.id).map((entry) => {
    const other = entry.other ? findCard(frame, entry.other) : null;
    const v = versionOf(card, entry.revision), ov = other ? versionOf(other, entry.otherRevision) : 0;
    return { ...entry, version: v, otherCaption: entry.other ? `${caption(other)}${ov ? ` v${ov}` : ''}` : '' };
  });
  return { rows, related, merges, inMain: laneOf(frame, card) === MAIN };
}

// A revision to restore as a new draft on `card`: a copy of the chosen one, on top of the current draft, without the
// agent job or branch origin of the original. The caller adds it with undo; approvals are never touched.
export function restoredDraft(card, revision, { id, stamp, from = null }) {
  const copy = structuredClone(revision);
  for (const key of ['jobId', 'blender', 'earlier', 'branchedFrom', 'copiedFrom', 'restoredRevision', 'restoredFrom', 'snapshot', 'lineage']) delete copy[key];
  if (from?.cardId) copy.restoredFrom = { cardId: from.cardId, revisionId: revision.id, ...(from.approvalId && { approvalId: from.approvalId }) };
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
      !r.current || r.ancestor ? button('restore-revision', 'Restore as new draft', '', { value: `${thisCard.id}:${r.cardId}:${r.revisionId}${r.approvalId ? `:${r.approvalId}` : ''}` }) : '',
    ].join('');
    return `${head}<div class="sb-history-item sb-tl-item${r.ancestor ? ' is-ancestor' : ''}${r.current && !r.ancestor ? ' is-current' : ''}" data-sb-timeline-row="${esc(r.key)}">
      <label class="sb-tl-pick" title="Choose two revisions to compare"><input type="checkbox" data-sb-timeline-pick value="${esc(r.key)}" aria-label="Compare ${esc(name.replace(/<[^>]*>/g, ''))}"></label>
      ${preview(r.revision, r)}<div class="sb-history-copy"><strong>${name}</strong>${badge(r)}<span>${esc(meta(r))}</span>${r.changes.length ? `<span class="sb-tl-change">${esc(r.changes.join(' · '))}</span>` : ''}${r.notes && !r.changes.includes(r.notes) ? `<span>${esc(r.notes)}</span>` : ''}</div>
      <div class="sb-tl-actions">${actions}</div></div>`;
  }).join('');
  const lanes = related.length ? `<p class="sb-tl-related">Also in ${related.map((item) => `${esc(item.lane || item.caption)} · v${item.version}${item.approval === 'approved' ? ' approved' : ''} ${button('timeline-lane', 'Compare', '', { css: 'sb-quiet', value: `${thisCard.id}:${item.cardId}:${item.revisionId}` })}${inMain && !item.inMain ? button('replace-main', 'Use in Main', '', { css: 'sb-quiet', value: item.cardId }) : ''}`).join(' ')}</p>` : '';
  const merged = merges.length ? `<ul class="sb-tl-merges">${merges.map((m) => `<li>${m.role === 'in'
    ? `${m.version ? `v${m.version} brought` : 'Brought'} into ${esc(m.targetName)}${m.laneName ? ` from ${esc(m.laneName)}` : ''}${m.other ? `, replacing ${esc(m.otherCaption)}` : ''}`
    : `${m.version ? `v${m.version} moved` : 'Moved'} aside${m.laneName ? ` to ${esc(m.laneName)}` : ''} when ${esc(m.otherCaption)} came into ${esc(m.targetName)}`}${m.created ? ` · ${esc(dateLabel(m.created))}` : ''}</li>`).join('')}</ul>` : '';
  // Two numbering scopes meet here once an object has several directions (20-E).
  const scope = related.length ? '<p class="sb-tl-scope" data-sb-tl-scope>v1, v2… count this card’s revisions. Asset revisions (V1, V2…) count every direction of the object.</p>' : '';
  return `<section class="sb-timeline" data-sb-timeline><div class="sb-tl-head"><h3>Revision timeline</h3>${button('timeline-compare', 'Compare selected', 'compare', { disabled: true })}</div>${scope}${lanes}${merged}${items}</section>`;
}
