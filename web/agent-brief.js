// Build a job from one board snapshot. No UI state, scheduling or result callbacks.
import * as gates from './gates.js';
import { activeApproval, activeRevision, safeURL } from './revisions.js';
import { branchOf, laneLabel, laneNotes, laneOf, mainName, MAIN } from './alternatives.js';
import { normalizeSpatial3d, spatial3dBrief, spatial3dData } from './spatial3d.js';

// Everything approved so far, and the cards linked to it by an arrow. The selected card and its sources are required.
// The rest is background, most useful first: Hoard knows the file sizes and leaves out what does not fit the job.
function stepInputs({target, stage, stages, upstream, thread, threadName, media}, inputs) {
  const shared = [...inputs];
  const add = (name, revision, background) => {
    const { file, view } = media(revision);
    for (const [label, url] of [[name, file], [`${name} · view`, view]]) {
      if (url && !shared.some((input) => input.url === url)) shared.push({ name: label, url, ...(background && { background }) });
    }
  };
  if (upstream) for (const item of upstream) add(item.title,item.revision);
  for (const key of stages.slice(0, stages.indexOf(stage))) {
    const phase = target.frames[key];
    const accepted = upstream
      ? upstream.find(item => item.boardId === target.id && item.stage === key)?.result
      : activeApproval(phase);
    if (!accepted) continue;
    add(accepted.snapshot.caption, accepted.snapshot.revision, true);
    for (const { from, to } of phase.links || []) {
      const other = from === accepted.cardId ? to : to === accepted.cardId ? from : null;
      const card = phase.cards.find((entry) => entry.id === other && entry.kind !== 'note');
      if (card) add(card.caption, activeRevision(card), true);
    }
  }
  if (upstream) for (const item of thread) add(item.title,item.revision,true);
  // Drafts of different gates often share a title, so each file is named after its gate too.
  for (const item of thread) {
    const { file, view } = media(item.revision);
    const input = shared.find(({url}) => url === (file || view));
    if (input) input.name = threadName(item);
  }
  return shared;
}

function describeBoard({target, stage, stages, labels, shared, pinned}) {
  // An approved alternative supplies its own shared notes to later stages.
  // Unrelated stages still contribute only main and global notes.
  const visibleNotes = new Map(stages.map((s) => {
    const f = target.frames[s];
    if (s === stage) return [s, new Set(shared.map((note) => note.id))];
    const pin = pinned.find(dep => dep.boardId === target.id && dep.stage === s);
    if (pin) {
      const source = f.cards.find(c => c.id === pin.cardId);
      const notes = laneNotes(f, source ? laneOf(f, source) : MAIN, pin.revisionId);
      return [s, new Set(notes.filter(note => !note.private).map(note => note.id))];
    }
    const notes = (f?.cards || []).filter((c) => c.kind === 'note' && c.private !== true && laneNotes(f, MAIN,
      c.pin ? activeRevision((f.cards || []).find((item) => item.id === c.pin.cardId))?.id : undefined).includes(c));
    return [s, new Set(notes.map((note) => note.id))];
  }));
  const objectLabel = (stageKey, id) => {
    const f = target.frames[stageKey];
    if (!f) return id;
    if (String(id).startsWith('@frame/')) {
      const g = (f.groups || []).find((group) => '@frame/' + group.id === id);
      return g ? `Frame "${g.title}"` : id;
    }
    const c = (f.cards || []).find((item) => item.id === id);
    if (!c) return id;
    if (c.kind !== 'note') return `Card "${c.caption}"`;
    return visibleNotes.get(stageKey)?.has(c.id) ? `Note "${c.caption}: ${c.text}"` : 'Note (not shared with this job)';
  };
  const boardSummary = stages.filter(s=>!target.flow?.skip.includes(s)).map((s) => {
    const f = target.frames[s];
    if (!f) return '';
    const label = labels[s] || s;
    const accepted = activeApproval(f);
    const drafts = (f.cards || []).filter((c) => c.kind !== 'note').map((c) => {
      const rev = activeRevision(c);
      const tag = accepted?.cardId === c.id ? ' [approved]' : f.pick === c.id ? ' [pick]' : '';
      return `${c.caption}${tag}${rev?.notes ? ` (${rev.notes})` : ''}`;
    });
    const notes = (f.cards || []).filter((c) => c.kind === 'note' && visibleNotes.get(s)?.has(c.id)).map((n) => `${n.caption}: ${n.text}`);
    const frames = (f.groups || []).map((g) => `Frame "${g.title}": ${(g.cardIds || []).map((id) => objectLabel(s, id)).join(', ')}`);
    const links = (f.links || []).map((l) => `${objectLabel(s, l.from)} -> ${objectLabel(s, l.to)}`);
    if (!drafts.length && !notes.length && !frames.length && !links.length) return '';
    return [`Stage: ${label}${s === stage ? ' (current)' : ''}`,
      drafts.length && `  Drafts: ${drafts.join('; ')}`,
      notes.length && `  Notes: ${notes.join(' | ')}`,
      frames.length && `  Frames: ${frames.join('; ')}`,
      links.length && `  Arrows: ${links.join('; ')}`].filter(Boolean).join('\n');
  }).filter(Boolean).join('\n');
  const crossArrows = (target.links || []).filter(l=>!target.flow?.skip.some(id=>id===l.from.stage || id===l.to.stage)).map((l) =>
    `${labels[l.from.stage] || l.from.stage} ${objectLabel(l.from.stage, l.from.cardId)} -> ${labels[l.to.stage] || l.to.stage} ${objectLabel(l.to.stage, l.to.cardId)}`);
  return { boardSummary, crossArrows };
}

function describeReview({selected, revision, related, stage, media}) {
  const hasArt = rev => rev?.markup?.layers?.length || rev?.markup?.paths?.length;
  const annotated = hasArt(revision) ? revision : hasArt(related?.revision) ? related.revision : null;
  const art = annotated && media(annotated);
  const spatial = art?.drawable ? {
    url: art.view, markup: structuredClone(annotated.markup),
    name: annotated === revision ? selected.caption : related.title,
  } : undefined;
  // A 3D review travels as a written brief plus its annotated view; the model file itself is the original.
  // A new draft starts from the approved one, so the 3D edits made there travel with it.
  const reviewed = revision || related?.revision, reviewedName = selected?.caption || related?.title;
  const review = normalizeSpatial3d(reviewed?.spatial3d);
  const reviewView = review && safeURL(review.view);
  const modelFile = review ? media(reviewed).file : '';
  const dataName = review ? `${(reviewedName || 'model').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'model'}-spatial-review.json` : '';
  // The complete review travels as a separate JSON attachment; the brief is readable directions only.
  const spatialData = review ? { name: dataName, document: spatial3dData(review, { title: reviewedName, file: modelFile, view: reviewView,
    revision: reviewed.id, card: selected?.id, stage: selected ? stage : related.stage }), files: [modelFile, reviewView].filter(Boolean) } : undefined;
  const brief = review ? spatial3dBrief(review, { title: reviewedName, file: modelFile, view: reviewView, dataFile: dataName }) : '';
  return { spatial, spatialData, brief, reviewView, reviewedName };
}

// The notes pinned on this draft in Focus, so the prompt shows what was asked. A job's request holds 4000 characters,
// so a long list stops at a whole note; the context and the review files keep every one.
function pinnedNotes(revision) {
  const pins = normalizeSpatial3d(revision?.spatial3d)?.pins || [];
  const drawn = (revision?.markup?.layers || []).filter((layer) => layer.type === 'note');
  const notes = [...pins, ...drawn].filter(({ text }) => text?.trim())
    .map(({ object, text }) => object ? `${object}: ${text.trim()}` : text.trim());
  let length = 0;
  const shown = notes.filter((note) => (length += note.length + 1) <= 2000);
  if (shown.length < notes.length) shown.push(`${notes.length - shown.length} more in the shared review.`);
  return shown.join('\n');
}

export function buildAgentBrief({target, stage, stages, labels, selected, related, pinned, upstream, thread = [], media, includeApproved = false}) {
  const frame = target.frames[stage];
  const revision = activeRevision(selected);
  // Only this lane's shared notes and notes marked global: Main's notes never reach an alternative's job, nor the reverse.
  const lane = selected ? laneOf(frame, selected) : MAIN;
  const laneName = frame.branches?.length ? (lane === MAIN ? mainName(frame) : laneLabel(frame, selected)) : '';
  const shared = laneNotes(frame, lane, revision?.id).filter((card) => card.private !== true);
  const laneShared = shared.filter((note) => note.global !== true), globalShared = shared.filter((note) => note.global === true);
  const { boardSummary, crossArrows } = describeBoard({ target, stage, stages, labels, shared, pinned });
  const { spatial, spatialData, brief, reviewView, reviewedName } = describeReview({ selected, revision, related, stage, media });
  const sourceNotes = upstream?.map(({result, revision}) => [
    result?.rationale, revision.assessment?.summary, revision.notes,
    revision.cues?.map(c => `${c.time} s · ${c.label}`).join('\n'),
  ].filter(Boolean).join('\n')).filter(Boolean).join('\n');
  const threadName = item => `${item.boardId === target.id ? labels[item.stage] : 'Linked board'}: ${item.title}`;
  const base = thread.find(item => item.revision.id === related?.revision?.id);
  let context = [target.brief,
    target.gates && `Mode: ${gates.modes[gates.gateMode(target, stage)]} · Gate: ${labels[stage]}`,
    sourceNotes,
    thread.length && `This step's thread, oldest first. ${base && !selected ? `Build on "${threadName(base)}". ` : ''}The rest is reference:\n${
      thread.toReversed().map(item => `- ${threadName(item)}`).join('\n')}`,
    related && `Inherited reference: ${related.title}`, selected && `Selected draft: ${selected.caption}`,
    selected && branchOf(frame, selected) && `Direction: alternative ${laneLabel(frame, selected)} of this phase (main direction: ${mainName(frame)}). Work on this alternative only.`,
    laneShared.length && `${laneName ? `Notes for ${laneName}` : 'Notes'}:\n${laneShared.map((note) => `- ${note.caption}: ${note.text}`).join('\n')}`,
    globalShared.length && `Notes for every direction:\n${globalShared.map((note) => `- ${note.caption}: ${note.text}`).join('\n')}`,
    boardSummary && `Full board context:\n${boardSummary}`,
    crossArrows.length && `Cross-stage arrows:\n${crossArrows.map((line) => `- ${line}`).join('\n')}`, brief].filter(Boolean).join('\n\n');
  // Shorten at a paragraph, never mid-line; exact spatial data is in its attachment, not here.
  if (context.length > 27000) {
    const cut = context.lastIndexOf('\n', 26800);
    context = `${context.slice(0, cut > 20000 ? cut : 26800)}\n… (shortened${spatialData ? '; every entry is in the spatial JSON attachment' : ''})`;
  }
  const inputs = [];
  for (const [name, entry] of [[related?.title, related?.revision], [selected?.caption, revision]]) {
    if (!name || !entry) continue;
    const { file, view } = media(entry);
    const url = file || view;
    if (!inputs.some((input) => input.url === url) && url) inputs.push({ name, url });
  }
  if (spatial && !inputs.some(input => input.url === spatial.url)) inputs.push({name:spatial.name, url:spatial.url});
  if (reviewView && !inputs.some((input) => input.url === reviewView)) inputs.push({ name: `${reviewedName} · 3D review view`, url: reviewView });
  const revisionID = revision?.id || `stage:${target.id}:${stage}`;
  // Where this job came from and where its drafts return, stored with the job (survives renames, collapses, restarts).
  const route = { lane, laneName, card: selected?.id || '', cardName: selected?.caption || '', revision: revision?.id || '',
    notes: laneShared.map((note) => note.id), globalNotes: globalShared.map((note) => note.id) };
  const gate = target.gates?.find(g=>g.id===stage);
  return { stage, board: target.id, request: gate && gates.promptFor(gate) + (selected ? `\n\nChange this: ${pinnedNotes(revision)}` : ''), context, spatial, spatialData, revision: revisionID, dependencies: pinned, route,
    inputs: includeApproved ? stepInputs({target, stage, stages, upstream, thread, threadName, media}, inputs) : inputs };
}
