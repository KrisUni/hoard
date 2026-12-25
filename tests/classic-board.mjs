// A classic six-phase location board with picture drafts, for board tests.
import {RECIPES, STAGES} from '../web/board-stages.js';

export function sampleData() {
  const board = { id: 'east-approach', title: 'East approach', recipe: 'location', stage: 'concept', parent: null,
    brief: 'Ruined Gothic crossing. Keep the doorway visible from the first step. Leave the central path exposed.',
    frames: Object.fromEntries(RECIPES.location.stages.map(stage =>
      [stage, { cards: [], pick: null, evidence: {}, approvals: [], approvalId: null }])) };
  const frame = board.frames.concept;
  const art = [
    ['causeway', 'Root causeway', 0, 62, 235, 225, 'A'],
    ['tower', 'Fallen bell tower', 256, 14, 414, 258, 'B'],
    ['lift', 'Pilgrim’s lift', 693, 81, 264, 206, 'C'],
  ];
  frame.cards = art.map(([id, title, x, y, w, h, option]) => ({ id, kind: 'draft', x, y, w, h, caption: title, option,
    revisionId: `${id}-v1`, revisions: [{ id: `${id}-v1`, title, url: `/drafts/${id}.jpg`, kind: 'Concept art' }] }));
  frame.cards.push({ id: 'keep', kind: 'note', x: 983, y: 29, w: 227, h: 153, caption: 'Keep',
    text: 'The doorway must be visible from the first step. Keep the crossing exposed.', private: true });
  frame.pick = 'tower';
  return { activeBoard: board.id, boards: [board] };
}

const examples = {
  whitebox: [
    ['whitebox', 'Crossing blockout', 'Volume study'],
    ['plan', 'Route & sightline', 'Plan study'],
    ['Scale', 'Try a 4 m deck. Walk the bend with the camera at shoulder height. Can you still see the arch?'],
  ],
  build: [
    ['kit', 'Modular stone kit', 'Exploded view'],
    ['span', 'Assembled span', 'Elevation study'],
    ['Mesh checks', 'Snap two bays together. Check the collision seam and keep the pivot on the deck edge.'],
  ],
  surface: [
    ['stone', 'Wet limestone & moss', 'Material study'],
    ['ember', 'Lantern pulse', 'VFX timing study'],
    ['Light', 'Let moss gather in the joints. Keep the brightest amber light inside the doorway.'],
  ],
  game: [
    ['tower', 'Approach · mock player view', 'Concept proxy'],
    ['plan', 'Camera stops', 'Playtest plan'],
    ['Playtest', 'Replace the concept proxy with an Unreal capture. Check the arch at all three stops.'],
  ],
  review: [
    ['handoff', 'Handoff checklist', 'Draft only'],
    ['tower', 'Original art direction', 'Comparison'],
    ['Pending', 'Compare the capture with the concept. Record traversal and frame time before signing off.'],
  ],
};

// Give the examples different compositions using ordinary, editable placements.
const placements = {
  whitebox:[[0,0,538,270],[567,53,382,215],[976,3,234,178]],
  build:[[38,104,448,252],[518,0,660,371],[106,443,332,135]],
  surface:[[0,0,368,207],[396,5,414,233],[841,32,292,150]],
  game:[[0,8,737,414],[768,0,426,240],[785,320,350,145]],
};

export function populateExample(board, stages = STAGES) {
  board.walkthrough = true;
  const pins = [];
  for (const [stage, frame] of Object.entries(board.frames)) {
    if (examples[stage]) {
      const [primary, alternate, [caption, text]] = examples[stage];
      frame.cards = [primary, alternate].map(([name, title, kind], i) => {
        const id = stage + '-' + name;
        const revision = {id:id + '-v1', title, kind, url:'/drafts/' + name + '.jpg'};
        return {id, kind:'draft', caption:title, x:i ? 510 : 0, y:i ? 12 : 0, w:i ? 448 : 486,
          h:i ? 252 : 273, revisionId:revision.id, revisions:[revision]};
      });
      frame.cards.push({id:stage+'-note', kind:'note', caption, text, x:983, y:24, w:227, h:183, private:true});
      placements[stage]?.forEach(([x,y,w,h],i) => Object.assign(frame.cards[i], {x,y,w,h}));
      if (stage === 'review') break;
      frame.pick = frame.cards[0].id;
    }
    const card = frame.cards.find(item => item.id === frame.pick);
    const revision = card.revisions[0];
    const checks = Object.fromEntries(stages[stage].checks.map(check => [check, true]));
    const notes = frame.cards.filter(item => item.kind === 'note');
    frame.approvalId = 'example-' + stage;
    frame.evidence[revision.id] = {...checks};
    frame.checkInputs = {[revision.id]:JSON.stringify(pins.map(pin => [pin.stage, pin.cardId, pin.revisionId]))};
    frame.approvals.push({
      id:frame.approvalId, cardId:card.id, revisionId:revision.id, checks,
      rationale:'Illustrative approval only. No engine measurements were taken.',
      created:new Date().toISOString(), dependencies:[...pins],
      snapshot:structuredClone({caption:card.caption, revision, brief:board.brief, notes}),
    });
    pins.push({boardId:board.id, stage, cardId:card.id, revisionId:revision.id});
  }
  return board;
}
