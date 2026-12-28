import {setPick} from './picks.js';
import {install, instance} from './gates.js';

const picture = name => ({url:'/storyboard-art/' + name + '.jpg'});

// One character from concept to walk cycle. Without the models it stops at the style sheet.
export function almosBoard(models = {}, id = 'demo-almos') {
  const gates = ['concept', 'palette', 'style_sheet', 'whitebox', 'geometry', 'texturing', 'animation'].map(kind => instance(kind));
  const board = install({
    id, title:'Almos', recipe:'asset', walkthrough:!!models.walk,
    brief:'A wanderer of the Shadowlands. Keep the serpent ring, the plum scarf and the sword on his back.',
  }, {mode:'asset', gates, finalReview:true});
  const pins = {};

  function study(stage, caption, file, from, size = {w:360, h:270}) {
    if (!file) return;
    const frame = board.frames[stage];
    const gate = gates.find(g => g.id === stage);
    const cardId = 'almos-' + stage;
    const dependencies = from.map(name => pins[name]);
    const revision = {...file, id:cardId+'-1', title:caption, kind:'Demo · '+gate.label, dependencies};
    frame.cards.push({id:cardId, kind:'draft', caption, x:400 - size.w/2, y:0, ...size, revisionId:revision.id, revisions:[revision]});
    setPick(frame, frame.cards[0], 'demo');
    pins[stage] = {boardId:board.id, stage, cardId, revisionId:revision.id};
    board.stage = stage;
    if (stage === 'animation') return;  // left for the visitor to review
    const checks = Object.fromEntries(gate.checks.map(check => [check,true]));
    frame.approvalId = 'example-' + stage;
    frame.approvals.push({id:frame.approvalId, cardId, revisionId:revision.id, dependencies, checks,
      created:new Date().toISOString(), rationale:'Illustrative approval for the editable demo.',
      snapshot:structuredClone({caption, revision, brief:board.brief, notes:[]})});
    frame.evidence[revision.id] = {...checks};
  }

  study('concept', 'Concept', picture('concept'), [], {w:240, h:360});
  study('palette', 'Color palette', picture('palette'), ['concept']);
  study('style_sheet', 'Style sheet', picture('style-sheet'), ['concept','palette'], {w:400, h:273});
  study('whitebox', 'Whitebox', models.whitebox, ['concept','style_sheet']);
  study('geometry', 'Geometry', models.geometry, ['whitebox','concept','style_sheet']);
  study('texturing', 'Textured', models.textured, ['geometry','concept','style_sheet','palette']);
  study('animation', 'Casual walk', models.walk, ['texturing','concept','style_sheet']);
  if (models.walk) board.frames.animation.cards.push({id:'guide', kind:'note', caption:'Try it', private:true,
    x:640, y:20, w:250, h:210, text:'Play the walk on its card. Double-click any model to turn it around, move a part and save a revision. This gate is still waiting for your approval.'});
  return board;
}
