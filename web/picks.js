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
