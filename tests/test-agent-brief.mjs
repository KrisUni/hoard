// No browser required. A brief is a snapshot of a specific job, independent of the current selection.
import assert from 'node:assert/strict';
import { buildAgentBrief } from '../web/agent-brief.js';

const draft = id => ({ id, kind: 'draft', caption: id, revisionId: id + '-1',
  revisions: [{ id: id + '-1', url: '/' + id + '.png' }] });
const note = (id, fields = {}) => ({ id, kind: 'note', caption: id, text: id, ...fields });
const selected = { ...draft('ice'), branch: 'B' };
selected.revisions[0].markup = { paths: [{ color: 'blue' }] };
const source = draft('tower');
const references = Array.from({ length: 10 }, (_, i) => draft('ref' + i));
const target = { id: 'keep', mode: 'asset', gates: [{ id: 'concept', kind: 'concept' }, { id: 'build', kind: 'geometry', instructions: '' }], frames: {
  concept: { pick:source.id, cards: [source, ...references], approvalId: 'approved', approvals: [
    { id: 'approved', cardId: source.id, snapshot: { caption: source.caption, revision: source.revisions[0] } }
  ], links: references.map(card => ({ from: card.id, to: source.id })) },
  build: { cards: [selected, note('main-only'), note('all', { global: true }), note('private-text', { private: true, global: true }),
    note('widen', { pin: { cardId: 'ice', revisionId: 'ice-1' } }),
    note('old-text', { pin: { cardId: 'ice', revisionId: 'ice-0' } })],
    branches: [{ id: 'B', letter: 'B', name: 'Frost' }],
    groups: [{ title: 'work', cardIds: ['ice', 'private-text'] }],
    links: [{ from: 'main-only', to: 'ice' }] },
}, links: [{ from: { stage: 'concept', cardId: 'tower' }, to: { stage: 'build', cardId: 'private-text' } }] };
const config = { target, stage: 'build', stages: ['concept', 'build'], labels: { concept: 'Concept', build: 'Build' },
  selected, related: { title: source.caption, revision: source.revisions[0] }, pinned: [],
  upstream: [{ boardId: 'keep', stage: 'concept', title: source.caption, revision: source.revisions[0],
    result: { cardId: source.id, snapshot: { caption: source.caption, revision: source.revisions[0] } } }],
  media: rev => ({ file: rev.url, view: rev.url, drawable: true }) };
const snapshot = structuredClone(target);
const result = buildAgentBrief({ ...config, includePicked: true });
assert.deepEqual(target, snapshot);
assert.equal(result.revision, 'ice-1');
assert.equal(result.route.lane, 'B');
assert.deepEqual(result.route.notes, ['widen']);
assert.deepEqual(result.route.globalNotes, ['all']);
assert.match(result.context, /widen/);
assert.doesNotMatch(result.context, /private-text|main-only|old-text/);
assert.deepEqual(result.inputs.map(input => input.url), ['/tower.png', '/ice.png', ...references.map(c => c.revisions[0].url)]);
assert.deepEqual(result.inputs.map(input => !!input.background), [false, false, ...references.map(() => true)], 'the server may leave out linked references');
assert.equal(buildAgentBrief(config).inputs.length, 2);
const fresh = buildAgentBrief({ ...config, selected: null });
assert.equal(fresh.revision, 'stage:keep:build');
assert.equal(fresh.route.card, '');
assert.match(fresh.context, /main-only/);
assert.doesNotMatch(fresh.context, /widen|private-text/);
// The whole thread travels. Pinned sources are required, and linked references come before the rest of the thread.
const thread = Array.from({ length: 30 }, (_, i) => ({ boardId: 'keep', stage: 'concept', title: 'step' + i, revision: draft('step' + i).revisions[0] }));
const long = buildAgentBrief({ ...config, upstream: thread.slice(0, 1), thread, includePicked: true }).inputs;
assert.deepEqual(long.filter(input => !input.background).map(input => input.url), ['/tower.png', '/ice.png', '/step0.png']);
assert.equal(long.length, 2 + thread.length);
selected.revisions[0].markup.paths[0].color = 'red';
assert.equal(result.spatial.markup.paths[0].color, 'blue');
// The notes pinned in Focus are in the prompt, by part. A long list stops at a whole note within the job's limit.
const pin = (object, text) => ({ point: [0, 0, 1], object, text });
const requestWith = fields => {
  Object.assign(selected.revisions[0], fields);
  return buildAgentBrief(config).request.split('Change this: ')[1];
};
assert.equal(requestWith({ markup: null }), '');
assert.equal(requestWith({ spatial3d: { pins: [pin('Skirt', 'more torn'), pin('Hood', ' ')] }, markup: { layers: [{ type: 'note', text: 'darker' }, { type: 'draw' }] } }),
  'Skirt: more torn\ndarker');
const many = requestWith({ spatial3d: { pins: Array.from({ length: 20 }, () => pin('Cape', 'x'.repeat(390))) }, markup: null });
assert.equal(many, [...Array(5).fill('Cape: ' + 'x'.repeat(390)), '15 more in the shared review.'].join('\n'));
assert.equal(buildAgentBrief({ ...config, selected: null }).request.includes('Change this'), false);
console.log('PASS isolated brief, note visibility through links and frames, annotations and required inputs');
