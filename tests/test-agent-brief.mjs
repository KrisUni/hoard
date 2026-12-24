// No browser required. A brief is a snapshot of a specific job, independent of the current selection.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAgentBrief } from '../web/agent-brief.js';

const draft = id => ({ id, kind: 'draft', caption: id, revisionId: id + '-1',
  revisions: [{ id: id + '-1', url: '/' + id + '.png' }] });
const note = (id, fields = {}) => ({ id, kind: 'note', caption: id, text: id, ...fields });
const selected = { ...draft('ice'), branch: 'B' };
selected.revisions[0].markup = { paths: [{ color: 'blue' }] };
const source = draft('tower');
const references = Array.from({ length: 10 }, (_, i) => draft('ref' + i));
const target = { id: 'keep', frames: {
  concept: { cards: [source, ...references], approvalId: 'approved', approvals: [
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
  selected, related: { title: source.caption, revision: source.revisions[0] }, pinned: [], upstream: null,
  media: rev => ({ file: rev.url, view: rev.url, drawable: true }) };
const snapshot = structuredClone(target);
const result = buildAgentBrief({ ...config, includeApproved: true });
assert.deepEqual(target, snapshot);
assert.equal(result.revision, 'ice-1');
assert.equal(result.route.lane, 'B');
assert.deepEqual(result.route.notes, ['widen']);
assert.deepEqual(result.route.globalNotes, ['all']);
assert.match(result.context, /widen/);
assert.doesNotMatch(result.context, /private-text|main-only|old-text/);
assert.deepEqual(result.inputs.map(input => input.url), ['/tower.png', '/ice.png', ...references.slice(0, 6).map(c => c.revisions[0].url)]);
assert.equal(buildAgentBrief(config).inputs.length, 2);
const fresh = buildAgentBrief({ ...config, selected: null });
assert.equal(fresh.revision, 'stage:keep:build');
assert.equal(fresh.route.card, '');
assert.match(fresh.context, /main-only/);
assert.doesNotMatch(fresh.context, /widen|private-text/);
// A long thread fills the brief to exactly what the server accepts, never past it.
const thread = Array.from({ length: 13 }, (_, i) => ({ boardId: 'keep', stage: 'concept', title: 'step' + i, revision: draft('step' + i).revisions[0] }));
const serverLimit = Number(readFileSync(new URL('../jobs.py', import.meta.url), 'utf8').match(/^MAX_JOB_REFERENCES = (\d+)$/m)[1]);
assert.equal(buildAgentBrief({ ...config, upstream: [], thread, includeApproved: true }).inputs.length, serverLimit);
selected.revisions[0].markup.paths[0].color = 'red';
assert.equal(result.spatial.markup.paths[0].color, 'blue');
console.log('PASS isolated brief, note visibility through links and frames, annotations and input limits');
