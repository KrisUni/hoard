// Displaying a revision is independent of the version chosen for production.
export function picked(frame) {
  const card = frame?.cards?.find(c => c.id === frame.pick && c.kind !== 'note');
  const id = frame?.pickInfo?.revisionId ?? card?.revisionId;
  return card?.revisions?.find(r => r.id === id);
}

export function setPick(frame, card, by, revisionId = card?.revisionId) {
  if (!card) {
    frame.pick = null;
    delete frame.pickInfo;
    return;
  }
  if (by !== 'person' && frame.pick === card.id && frame.pickInfo) return;
  frame.pick = card.id;
  frame.pickInfo = {revisionId, by};
}

export function pickRecord(frame) {
  const revision = picked(frame);
  if (!revision) return;
  const card = frame.cards.find(c=>c.id === frame.pick);
  const info = frame.pickInfo || {by:'legacy'};
  return {...info, cardId:card.id, revisionId:revision.id, dependencies:revision.dependencies || [],
    checks:frame.evidence?.[revision.id] || {}, snapshot:{caption:card.caption,revision},
    automatic:!['agent','person'].includes(info.by)};
}

export function pickLabel(choice) {
  if (choice?.by === 'agent') return 'Chosen by ' + choice.agent;
  if (choice?.by === 'range') return 'Picked by range';
  return choice?.by === 'person' ? 'Picked by you' : 'Picked';
}

export function eligible(revision) {
  return revision && revision.kind !== 'Checkpoint' && !revision.unfinished && !revision.earlier &&
    revision.assessment?.passed !== false && revision.agentReview?.passed !== false;
}
