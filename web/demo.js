import {install, instance} from './gates.js';

// Named sample projects use the same editable cards and pinned decisions as user boards.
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

export function populateExample(board, stages) {
  board.walkthrough = true;
  const pins = [];
  for (const [stage, frame] of Object.entries(board.frames)) {
    if (examples[stage]) {
      const [primary, alternate, [caption, text]] = examples[stage];
      frame.cards = [primary, alternate].map(([name, title, kind], i) => {
        const id = stage + '-' + name;
        const revision = {id:id + '-v1', title, kind, url:'/storyboard-art/' + name + '.jpg'};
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

export function demoProjects(sample, stages, models) {
  const east = populateExample(sample(), stages);
  const boards = [east];
  for (const [id, brief] of [['causeway', 'Explore a sheltered crossing through the roots.'],
    ['lift', 'Explore a vertical approach to the entrance.']]) {
    const next = sample();
    const frame = next.frames.concept;
    const card = frame.cards.find(item => item.id === id);
    Object.assign(card, {x:0, y:0, w:510, h:320, option:'A'});
    Object.assign(frame, {cards:[card], pick:id});
    Object.assign(next, {id:'sample-'+id, title:card.caption, brief});
    boards.push(next);
  }
  if (models) boards.unshift(knightStudy(models));
  return {activeBoard:boards[0].id, boards};
}

// Two editable paths share one blockout. Materials are left for the visitor to review.
function knightStudy(models) {
  const gates = ['concept', 'whitebox', 'geometry', 'materials'].map(kind => instance('asset', kind));
  const board = install({
    id:'demo-knight', title:'Death Knight', recipe:'asset', walkthrough:true,
    brief:'Keep the sword and cloak. Explore a gilded crown and a horned helm on the same silhouette.',
  }, {mode:'asset', gates, finalReview:true});
  board.stage = 'geometry';

  function study(stage, id, caption, file, x, dependencies) {
    const frame = board.frames[stage];
    const gate = gates.find(g => g.id === stage);
    const revision = {...file, id:id+'-1', title:caption, kind:'Demo · '+gate.label, dependencies};
    frame.cards.push({id, kind:'draft', caption, x, y:0, w:360, h:270, revisionId:revision.id, revisions:[revision]});
    frame.pick ??= id;
    if (stage !== 'materials') {
      const checks = Object.fromEntries(gate.checks.map(check => [check,true]));
      const approval = {id:'example-'+id, cardId:id, revisionId:revision.id, dependencies, checks,
        created:new Date().toISOString(), rationale:'Illustrative approval for the editable demo.',
        snapshot:structuredClone({caption, revision, brief:board.brief, notes:[]})};
      frame.approvals.push(approval);
      frame.approvalId ??= approval.id;
      frame.evidence[revision.id] = {...checks};
    }
    return {boardId:board.id, stage, cardId:id, revisionId:revision.id};
  }

  const concept = study('concept','knight','Crowned knight · reference',{url:models.ember.preview},220,[]);
  const block = study('whitebox','block','Shared blockout',models.block,220,[concept]);
  const crown = study('geometry','crown','Crown of thorns',models.crown,0,[block,concept]);
  const frost = study('geometry','frost','Horned helm',models.frost,440,[block,concept]);
  study('materials','ember','Ember · brass and crimson',models.ember,0,[crown,concept]);
  study('materials','ice','Frost · silver and teal',models.ice,440,[frost,concept]);
  board.frames.geometry.cards.push({id:'guide',kind:'note',caption:'Try both paths',private:true,
    x:855,y:35,w:250,h:210,text:'Click either helm to follow its path. Double-click to inspect the armour in 3D. Move a part and save a revision, or scroll down to review the colours.'});
  return board;
}
