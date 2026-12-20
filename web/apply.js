// Staged application (Canvas 1.26). A plan is a job of kind "apply": one to ten saved 3D reviews applied in Blender or
// Unreal, in order, when someone presses Apply plan there. Hoard stages it and keeps what the tool reports; nothing
// here touches a board or approves anything. These helpers read the board and the jobs list only.

export const TOOLS = { blender: 'Blender', unreal: 'Unreal' };
const MAX_STEPS = 10;

const revisionsOf = (card) => (Array.isArray(card?.revisions) ? card.revisions : []).filter((r) => r && r.id);
const activeApproval = (frame) => (frame?.approvals || []).find((approval) => approval.id === frame.approvalId) || null;
const transformsOf = (revision) => (revision?.spatial3d?.transforms || []).filter((t) => t?.original && t?.proposed);
const levelName = (path) => String(path || '').split('/').pop().split('.')[0];

// Every saved review with proposed transforms on a board, phase by phase: what a plan can be made of.
export function reviewSteps(board, stageOrder = Object.keys(board?.frames || {})) {
  const steps = [];
  for (const stage of stageOrder) {
    const frame = board?.frames?.[stage];
    const approval = activeApproval(frame);
    for (const card of frame?.cards || []) {
      if (card.kind === 'note') continue;
      revisionsOf(card).forEach((revision, index) => {
        const count = transformsOf(revision).length;
        if (!count) return;
        steps.push({ stage, card: card.id, cardName: card.caption || 'Card', revision: revision.id, version: index + 1, count,
          approved: approval?.cardId === card.id && approval.revisionId === revision.id, current: card.revisionId === revision.id });
      });
    }
  }
  return steps;
}

export function checkSteps(steps) {
  if (!steps.length) throw new Error('Choose at least one saved review.');
  if (steps.length > MAX_STEPS) throw new Error(`A plan has at most ${MAX_STEPS} steps.`);
  return steps;
}

// waiting · applying · applied · stopped · restored · failed · cancelled
export function planState(job) {
  if (job.status === 'queued') return 'waiting';
  if (job.status === 'working') return 'applying';
  if (job.status === 'ready' && job.partialRestore) return 'partial';
  if (job.status === 'ready') return job.restored ? 'restored' : job.applied?.stopped ? 'stopped' : 'applied';
  return job.status;
}

// Apply jobs of a board that are not dismissed, newest first; with a stage, those with a step in that phase.
export function planEntries(jobs, board, stage = '') {
  if (!board) return [];
  return (jobs || []).filter((job) => job?.kind === 'apply' && job.board === board.id && !job.dismissed
      && (!stage || (job.plan?.steps || []).some((step) => step.stage === stage)))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)));
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// "Bridge v1 → Tower v1"
export function stepsText(job) {
  return (job.plan?.steps || []).map((step) => `${step.cardName} v${step.version}`).join(' → ');
}

// One line for the history: what happened, where and by whom.
export function planLine(job) {
  const tool = TOOLS[job.plan?.tool] || 'the tool';
  const applied = job.applied;
  const where = applied?.file ? (job.plan.tool === 'unreal' ? levelName(applied.file) : applied.file.split(/[\\/]/).pop()) : '';
  const objects = applied ? new Set(applied.steps.flatMap((step) => step.objects.map((o) => o.object))).size : 0;
  const by = applied?.by ? ` by ${applied.by}` : '';
  if (job.plan?.tool === 'unreal' && !job.plan.target) {
    if (job.status === 'queued') return 'No target level saved. Cancel and stage again for a specific Unreal level.';
    if (job.status === 'ready' && !job.restored) return `Applied in Unreal${where ? ` · ${where}` : ''}${by}. Older record without actor identities. Restore manually.`;
  }
  switch (planState(job)) {
    case 'waiting': return `Waiting for ${tool}: ${job.plan.tool === 'blender' ? 'Apply plan in the Hoard panel' : 'Hoard, Apply plans in the editor'}`;
    case 'applying': return `${tool} is applying it`;
    case 'applied': return `Applied in ${tool}${where ? ` · ${where}` : ''}${by} · ${plural(objects, 'object')} · restore available`;
    case 'partial': return `Partially restored in ${tool} · ${job.partialRestore.left.length} unresolved · retry in ${tool}`;
    case 'stopped':
      if (applied.steps.length > applied.stopped.step) return `Partial change in ${tool} at step ${applied.stopped.step + 1}: ${applied.stopped.message} · restore available`;
      return `Applied steps 1 to ${applied.stopped.step} in ${tool}${where ? ` · ${where}` : ''}${by}, stopped at step ${applied.stopped.step + 1}: ${applied.stopped.message} · restore available`;
    case 'restored': return `Applied in ${tool}${where ? ` · ${where}` : ''}${by}, restored${job.restored.by ? ` by ${job.restored.by}` : ''}`;
    case 'cancelled': return 'Cancelled before it was applied';
    default: return job.message || 'Not applied';
  }
}

// What was left alone, per step, for the history list.
export function skippedLines(job) {
  const unresolved = (job.partialRestore?.left || []).map(s => `Restore left ${s.object} unresolved (${s.reason})`);
  return unresolved.concat((job.applied?.steps || []).flatMap((step, index) => (step.skipped || []).map((s) => `Step ${index + 1}: ${s.object} left alone (${s.reason})`)));
}

// Timeline lines for a reviewed revision: "Applied in Unreal · Harbor · by Sam · restore available" (derived from the
// jobs; nothing is stored on the revision).
export function appliedLines(jobs, boardId, cardId, revisionId) {
  return (jobs || []).filter((job) => job?.kind === 'apply' && job.board === boardId && (job.status === 'ready')
      && (job.applied?.steps || []).some((step) => step.card === cardId && step.revision === revisionId))
    .sort((a, b) => String(a.created).localeCompare(String(b.created)))
    .map(planLine);
}
