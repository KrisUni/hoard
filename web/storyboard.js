import * as gates from './gates.js';
import {gatePanel} from './gate-panel.js';
import {demoProjects, populateExample} from './demo.js';
import { forkBranch } from './branches.js';
import { arrowObject, endpoint, startArrow } from './arrows.js';
import { openWatch, paintWatch } from './watch.js';
import { decisionOn, fitsPath, followPath, offPath, stringsMarkup } from './paths.js';
import { dragVertically, nearestLine } from './fields.js';
import { shapesMarkup, arrowHandle, groupCards, ungroup, linkCards, unlink, pruneShapes, groupIds,
  linkPhases, phaseLinksMarkup, prunePhaseLinks } from './shapes.js';
import { markupLayer } from './markup.js';
import { createWheelLock, wheelZoomFactor, ZOOM_STEP } from './camera.js';
import { mountMap } from './map.js';
import { foldMap, coverPosition, finishFold, isFolding } from './folds.js';
import { openFocus } from './focus.js';
import { spatialLayer } from './spatial.js';
import { normalizeSpatial3d, spatial3dBrief, spatial3dData, spatial3dSummary } from './spatial3d.js';
import { historyMarkup } from './history.js';
import { cardTimeline, timelineMarkup, restoredDraft, versionOf, relatedCards } from './timeline.js';
import { createAlternative, duplicateCards, promoteBranch, renameLane, setCollapsed, pruneBranches, visibleCards,
  laneCards, laneLabel, nextLetter, lanesMarkup, headroom, branchOf, branchById, mainName, MAIN, laneOf, laneNotes, lanePlacement } from './alternatives.js';
import { replacePlan, resolvePlan, planKey, applyReplace, laneName, mergeImpact, mergeBlockers, removalBlockers, removalAffectsOthers, holdsSomething, impactWords, NEW, SKIP } from './merge.js';
import { mountCollections } from './collections.js';
import { pendingSends, blenderRevision, mergeCameras, sendSummary } from './blender.js';
import { captureEntries, captureRevision, findingSummary, capturesByCamera, CAPTURE_SIZES } from './unreal.js';
import { TOOLS, reviewSteps, checkSteps, planEntries, planState, planLine, skippedLines, stepsText, appliedLines } from './apply.js';
import { tokenCount, tokenLabel, tokenDetails } from './usage.js';
import {stepFields} from './step-dialog.js';
import { canMake, stepRequest } from './steps.js';

const ENDPOINT = '/api/workspace/boards';
const ITEM_MIME = 'application/x-hoard-item';
const EMPTY_FIELD = 370;
const DEFAULT_VIEW = { x: 0, y: 0, z: 1 };
const DRAFT_FORMATS = '.jpg,.jpeg,.png,.webp,.gif,.mp4,.webm,.glb,.fbx,.obj,.blend,.zip';
const ICONS = {
  pen: '<path d="m4 16 12-12 4 4-12 12H4v-4zm10-10 4 4M3 22h18"/>',
  group: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 3"/><path d="M7 8h6v5H7zm6 5h4v4h-4z"/>',
  branch: '<path d="M6 17V7m0 9c0-6 12 0 12-9"/><circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="6" cy="19" r="2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>', down: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  library: '<path d="M4 5h4v14H4zM10 5h4v14h-4zM16 6l3-1 4 13-3 1z"/>',
  note: '<path d="M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM15 21v-6h6M7 8h10M7 12h5"/>',
  undo: '<path d="M9 10 4 5l5-5M4 5h10a7 7 0 0 1 0 14H9" transform="translate(0 2)"/>',
  redo: '<path d="m15 10 5-5-5-5m5 5H10a7 7 0 0 0 0 14h5" transform="translate(0 2)"/>',
  map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',
  check: '<path d="m5 12 4 4L19 6"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.3"/><path d="m3 17 5-4 4 3 4-5 5 5"/>',
  cube: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
  film: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14m10-14v14M3 9h4m-4 6h4m10-6h4m-4 6h4"/>',
  pin: '<path d="m16 3 5 5-4 1-4 4v4l-2 2-6-6 2-2h4l4-4zM8 16l-5 5"/>',
  expand: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  hand: '<path d="M7 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 3-2 6-5 6h-2c-2 0-3-1-4-2l-4-4a1.5 1.5 0 0 1 2-2z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1"/>',
  compare: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14m-6-7h3m6 0h3m-10 2 2-2-2-2m8 0-2 2 2 2"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  upload: '<path d="M4 16v4h16v-4M12 16V4m-5 5 5-5 5 5"/>',
  sparkle: '<path d="M12 3c0 5-4 9-9 9 5 0 9 4 9 9 0-5 4-9 9-9-5 0-9-4-9-9zM5 4v4M3 6h4"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  history: '<path d="M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7m2-5v5l3 2"/>',
  download: '<path d="M4 16v4h16v-4M12 4v12m-5-5 5 5 5-5"/>',
};

const STAGES = {
  concept: { label: 'Concept', description: 'Collect references and compare a few directions.', accept: 'Choose direction', add: 'Add reference', empty: 'Add your first reference', checks: [] },
  whitebox: { label: 'Whitebox', description: 'Use plain geometry to check proportions, scale and modular bounds.', accept: 'Approve whitebox', add: 'Add blockout', empty: 'Add a blockout', checks: ['Scale and proportions checked', 'Footprint and modular snap bounds checked'] },
  detail: { label: 'Detail mesh', description: 'Review the detailed mesh, topology, UVs and pivot before texturing.', accept: 'Approve mesh', add: 'Add mesh draft', empty: 'Add a detail mesh draft', checks: ['Silhouette and proportions checked', 'Topology, UVs and pivot checked'] },
  base_color: { label: 'Base color', description: 'Lock the base color palette and material IDs before adding surface noise or wear.', accept: 'Approve base color', add: 'Add base color draft', empty: 'Add a base color pass', checks: ['Color palette and contrast checked', 'Material zones clearly separated'] },
  textures: { label: 'Textures & materials', description: 'Review roughness, normal, metallic, wear and decal passes on the 3D mesh.', accept: 'Approve textures', add: 'Add texture draft', empty: 'Add a textured mesh or material pass', checks: ['Roughness, normal and metallic response checked', 'Seams, tiling and wear checked'] },
  anim_brief: { label: 'Brief & reference', description: 'Lock reference footage, pose sheets and key gameplay cues.', accept: 'Approve brief', add: 'Add reference', empty: 'Add animation reference', checks: [] },
  key_poses: { label: 'Key poses', description: 'Review stepped blocking poses before splining motion.', accept: 'Approve key poses', add: 'Add blocking clip', empty: 'Add a key-pose blocking clip', checks: ['Silhouette readability checked', 'Anticipation, impact and recovery poses checked'] },
  timing: { label: 'Timing & motion', description: 'Check splined timing, root motion and weapon arcs.', accept: 'Approve timing', add: 'Add motion pass', empty: 'Add a timing and motion clip', checks: ['Pacing and weight checked', 'Arcs and root travel checked'] },
  anim_polish: { label: 'Polish & contacts', description: 'Verify foot locking, follow-through and loop or transition seams.', accept: 'Approve polish', add: 'Add polished clip', empty: 'Add a polished animation clip', checks: ['Foot contacts and weapon alignment checked', 'Transitions and secondary motion checked'] },
  vfx_concept: { label: 'Concept & timing', description: 'Lock the keyframe strip, duration and visual hierarchy.', accept: 'Approve VFX concept', add: 'Add VFX concept', empty: 'Add a VFX concept or timing strip', checks: [] },
  vfx_shape: { label: 'Shape & motion', description: 'Check emitter shape and motion without color distraction.', accept: 'Approve shape & motion', add: 'Add motion proxy', empty: 'Add a grayscale shape and motion draft', checks: ['Emitter bounds and scale checked', 'Speed and trajectory checked'] },
  vfx_color: { label: 'Color & value', description: 'Lock the value contrast and color palette.', accept: 'Approve color & value', add: 'Add color pass', empty: 'Add a color and value pass', checks: ['Contrast against dark and light backgrounds checked', 'Palette matches art direction'] },
  vfx_shaders: { label: 'Textures & shaders', description: 'Inspect flipbook playback, noise masks and tiling.', accept: 'Approve textures & shaders', add: 'Add shader draft', empty: 'Add flipbooks or shader capture', checks: ['Flipbook timing and seams checked', 'Shader readability checked'] },
  build: { label: 'Build', description: 'Review the geometry and kit pieces before adding surface detail.', accept: 'Approve geometry', add: 'Add mesh draft', empty: 'Add a mesh draft', checks: ['Scale and pivots checked', 'Collision checked', 'Topology and UVs checked'] },
  surface: { label: 'Surface and motion', description: 'Review the material, animation or effects against the approved work.', accept: 'Approve surface and motion', add: 'Add craft draft', empty: 'Add a craft draft', checks: ['Target inputs checked', 'Appearance or movement checked'] },
  material: { label: 'Material', description: 'Compare colour, tile size and roughness in neutral and scene lighting.', accept: 'Approve material', add: 'Add material draft', empty: 'Add a material draft', checks: ['Maps and colour space checked', 'Tiling and seams checked', 'Scene lighting and memory checked'] },
  animation: { label: 'Animation', description: 'Check anticipation, impact and recovery against the gameplay cue.', accept: 'Approve animation', add: 'Add an animation take', empty: 'Add an animation take', checks: ['Target skeleton checked', 'Foot contacts and root motion checked', 'Timing and transitions checked'] },
  effect: { label: 'VFX', description: 'Compare timing, readability and cost with a rough emitter.', accept: 'Approve effect', add: 'Add effect draft', empty: 'Add effect draft', checks: ['Timing and readability checked', 'Emitter bounds and cost checked'] },
  encounter: { label: 'Encounter', description: 'Align the takes to one gameplay event and capture a normal-speed pass.', accept: 'Approve encounter', add: 'Add encounter draft', empty: 'Add encounter draft', checks: ['Named event recorded', 'Gameplay timing checked', 'Readability checked'] },
  game: { label: 'In-engine QA', description: 'Attach a capture of the exact revisions in a separate project workspace.', accept: 'Approve capture', add: 'Add gameplay capture', empty: 'Add a gameplay capture', checks: ['Gameplay distance and lighting checked', 'Performance and readability checked'] },
  review: { label: 'Review', description: 'Review the selected revisions, evidence and dependencies.', accept: 'Keep as draft', add: 'Add review evidence', empty: 'Review the selected revisions', checks: [] },
};

const RECIPES = {
  asset: { label: '3D Asset (Layered)', stages: ['concept', 'whitebox', 'detail', 'base_color', 'textures', 'game'] },
  animation_layered: { label: 'Animation (Layered)', stages: ['anim_brief', 'key_poses', 'timing', 'anim_polish', 'game'] },
  vfx_layered: { label: 'VFX (Layered)', stages: ['vfx_concept', 'vfx_shape', 'vfx_color', 'vfx_shaders', 'game'] },
  location: { label: 'Location or mesh (Classic)', stages: ['concept', 'whitebox', 'build', 'surface', 'game', 'review'] },
  concept: { label: 'Concept only', stages: ['concept'] },
  material: { label: 'Texture or material', stages: ['material', 'game', 'review'] },
  animation: { label: 'Character animation (Classic)', stages: ['animation', 'game', 'review'] },
  effect: { label: 'Niagara VFX (Classic)', stages: ['effect', 'game', 'review'] },
  encounter: { label: 'Combined encounter', stages: ['encounter', 'game', 'review'] },
};

const icon = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const stamp = () => new Date().toISOString();
const duplicate = (value) => structuredClone(value);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const filename = (value) => String(value || '').split('/').pop();
const stripExtension = (value) => filename(value).replace(/\.[^.]+$/, '');
const trim = (value) => String(value || '').trim();
const stageKeys = (board) => board.gates?.map(g => g.id) || (RECIPES[board.recipe] || RECIPES.location).stages;
const activeRevision = (card) => card?.revisions?.find((revision) => revision.id === card.revisionId) || card?.revisions?.at(-1);
const activeApproval = (frame) => frame?.approvals?.find((approval) => approval.id === frame.approvalId);
const defaultFrame = (stage) => ({ cards: [], pick: null, evidence: {}, approvals: [], approvalId: null });

function boardRecord(title, recipe, brief, parent = null) {
  const stages = RECIPES[recipe].stages;
  return { id: uid(), title, recipe, brief, stage: stages[0], parent,
    frames: Object.fromEntries(stages.map((stage) => [stage, defaultFrame(stage)])) };
}

function sampleData() {
  const board = boardRecord('East approach', 'location', 'Ruined Gothic crossing. Keep the doorway visible from the first step. Leave the central path exposed.');
  board.id = 'east-approach';
  board.sample = true;
  const frame = board.frames.concept;
  const art = [
    ['causeway', 'Root causeway', 0, 62, 235, 225, 'A'],
    ['tower', 'Fallen bell tower', 256, 14, 414, 258, 'B'],
    ['lift', 'Pilgrim’s lift', 693, 81, 264, 206, 'C'],
  ];
  frame.cards = art.map(([id, title, x, y, w, h, option]) => ({ id, kind: 'draft', x, y, w, h, caption: title, option,
    revisionId: `${id}-v1`, revisions: [{ id: `${id}-v1`, title, url: `/storyboard-art/${id}.jpg`, kind: 'Concept art' }] }));
  frame.cards.push({ id: 'keep', kind: 'note', x: 983, y: 29, w: 227, h: 153, caption: 'Keep',
    text: 'The doorway must be visible from the first step. Keep the crossing exposed.', private: true });
  frame.pick = 'tower';
  return { activeBoard: board.id, boards: [board] };
}

function button(action, label, glyph = '', options = {}) {
  const { css = '', value, disabled = false, compact = false, iconOnly = false, pressed, title = label } = options;
  return `<button type="button" class="sb-btn ${css}${iconOnly ? ' sb-icon' : ''}" data-sb-action="${esc(action)}"${value === undefined ? '' : ` data-sb-value="${esc(value)}"`}${disabled ? ' disabled' : ''}${pressed === undefined ? '' : ` aria-pressed="${pressed}"`} title="${esc(title)}"${iconOnly ? ` aria-label="${esc(label)}"` : ''}>${glyph ? icon(glyph) : ''}${iconOnly ? '' : `<span${compact ? ' class="sb-label-sm"' : ''}>${esc(label)}</span>`}</button>`;
}

// Generated 3D previews, keyed by source content (see previews.py). Refreshed by each mounted board.
let generated = { sources: {}, previews: {} };
const MODEL_FILE = /\.(glb|gltf|fbx|obj|blend)$/i;

function generatedPreview(revision) {
  if (!revision) return null;
  // A retained or unverified older revision never borrows the preview of the source as it is today (20-A).
  const digest = (typeof revision.url === 'string' && generated.sources[`draft:${revision.url}`]) ||
    (!revision.retained && !revision.unverified && revision.asset?.uid && generated.sources[`catalogue:${revision.asset.uid}`]);
  return digest ? generated.previews[digest] || null : null;
}

function mediaURL(revision) {
  if (!revision) return '';
  if (revision.preview) return revision.preview;
  const first = revision.previews?.[0];
  if (typeof first === 'string') return first;
  if (first?.url) return first.url;
  const rendered = generatedPreview(revision)?.thumb || '';
  if (revision.url) return rendered && MODEL_FILE.test(revision.url.split(/[?#]/)[0]) ? rendered : revision.url;
  return revision.asset?.thumb && revision.asset.id && !revision.asset.offline ? `/thumb/${encodeURIComponent(revision.asset.id)}?s=1024` : rendered;
}

function safeURL(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return '';
  return url;
}

function matchMedia(url, extensions) {
  return extensions.test(url.split(/[?#]/)[0]);
}

function preview(revision, { controls = false, label = '', height, fallback } = {}) {
  const url = safeURL(mediaURL(revision));
  const video = matchMedia(url, /\.(webm|mp4)$/i);
  const image = url.startsWith('/thumb/') || matchMedia(url, /\.(jpe?g|png|gif|webp)$/i);
  const glyph = video ? 'film' : revision ? 'cube' : 'image';
  const pending = { queued: 'Preparing 3D preview', working: 'Preparing 3D preview', failed: '3D preview failed' }[generatedPreview(revision)?.status];
  const hint = fallback || (revision?.earlier ? 'Earlier brief' : pending || revision?.kind) || (revision?.asset?.offline ? 'Source offline' : 'No preview');
  const placeholder = `<div class="sb-preview-placeholder"${image || video ? ' hidden' : ''}>${icon(glyph, 26)}<span>${esc(hint)}</span></div>`;
  const content = image ? `<img draggable="false" decoding="async" alt="${esc(label)}" src="${esc(url)}">` : video ? `<video preload="metadata" playsinline ${controls ? 'controls' : 'muted'} aria-label="${esc(label)}" src="${esc(url)}"></video>` : '';
  return `<div class="sb-preview"${height ? ` style="height:${height}px"` : ''}>${content}${image && revision?.markup ? (revision.markup.version === 2 ? spatialLayer : markupLayer)(revision.markup, {url,fit:controls ? 'contain' : 'cover'}) : ''}${placeholder}</div>`;
}

// A GLB to explore live: the generated preview, or a GLB draft before its preview is ready.
function modelURL(revision) {
  if (!revision) return '';
  const generated = generatedPreview(revision);
  if (generated?.status === 'ready' && safeURL(generated.glb)) return generated.glb;
  const url = safeURL(revision.url);
  return url && /\.glb$/i.test(url.split(/[?#]/)[0]) ? url : '';
}

// A clip can be played, and a rig can be bent.
const moves = ({modelStats:stats}) => !!(stats?.clips?.length || stats?.bones?.length);

function drawable(revision) {
  const url = safeURL(mediaURL(revision));
  return url.startsWith('/thumb/') || matchMedia(url, /\.(jpe?g|png|gif|webp)$/i);
}

function position(card) { return `left:${Number(card.x)}px;top:${Number(card.y)}px;width:${Number(card.w)}px`; }

export async function mountStoryboard(root, { openAgent, runAgent, demo = false, project = 'Hoard', loadLive3d = () => import('./live3d.js'), loadFocus3d = () => import('./focus3d.js') } = {}) {
  root.classList.add('sb');
  root.innerHTML = '<div class="sb-host"></div><dialog class="sb-dialog"></dialog><aside class="sb-watch" aria-label="Agent run" hidden></aside><div class="sb-toast" role="status" hidden></div>';
  const host = root.querySelector('.sb-host');
  host.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;min-width:0';
  const dialog = root.querySelector('.sb-dialog');
  const toast = root.querySelector('.sb-toast');
  const watchPanel = root.querySelector('.sb-watch');
  let data, committed, serverRevision, pendingSave, saving, saveError, toastTimer, dialogSubmit, dialogID;
  let view = null;
  let cameraBoard;
  let legacyView;
  let phaseLayout = new Map();
  let cameraAnimation = 0;
  let wheelTarget, zoomTarget;
  const wheelLock = createWheelLock();
  let foldAnimation = false;
  let viewportMoved = false;
  let selection = new Set();
  let overview = false;
  let mapActive = true, disposeMap;
  const leaveMap = () => {
    mapActive = false;
    disposeMap?.();
    disposeMap = null;
  };
  let listMode = false;
  let hand = false;
  let connecting = null;
  let selectedLink = null;
  function resetTools() { connecting = selectedLink = pointer = null; }
  let space = false;
  let gesture;
  let pointer;
  let libraryMount;
  let saveViewTimer;
  const undos = [];
  const redos = [];
  const recoveryKey = 'hoard-pending-board-save';

  const board = () => data.boards.find((b) => b.id === data.activeBoard) || data.boards[0];
  const frame = () => board().frames[board().stage];
  const detailsFor = (id, target = board()) => gates.definition(target,id,STAGES);
  const isMesh = revision => !!modelURL(liveRevision(revision)) || MODEL_FILE.test(revision?.url || '');
  const inputsFor = (id, target = board()) => gates.sources(target,id,isMesh,target.flow?.skip);
  const labelsFor = target => Object.fromEntries(stageKeys(target).map(id => [id,detailsFor(id,target).label]));
  const info = () => detailsFor(board().stage);
  const currentCards = () => frame().cards;
  const named = (id) => currentCards().find((card) => card.id === id);
  const candidates = () => currentCards().filter((card) => card.kind !== 'note');
  const pickedCard = () => named(frame().pick);
  const selectedCards = () => currentCards().filter((card) => selection.has(card.id));
  const shownCards = (source = frame()) => visibleCards(source);
  const laneThumb = (card) => { const rev = liveRevision(activeRevision(card)); return drawable(rev) ? safeURL(mediaURL(rev)) || '' : ''; };
  const lanes = (source) => lanesMarkup(source, { thumb: laneThumb, icon: (name) => icon(name, 14) });
  const activeStage = () => board().stage;
  const section = (stage = activeStage()) => host.querySelector(`[data-sb-section="${stage}"]`);
  const viewport = () => host.querySelector('.sb-viewport');
  const selectedByStage = new Map();
  const stageSelection = stage => stage === activeStage() ? selection : selectedByStage.get(stage) || new Set();
  const pickedRevision = () => activeRevision(pickedCard());
  const dateLabel = (time) => time ? new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';

  function announce(message, undo = false) {
    clearTimeout(toastTimer);
    toast.innerHTML = `<span>${esc(message)}</span>${undo ? button('undo', 'Undo', '', { css: 'sb-quiet' }) : ''}`;
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4800);
  }

  // With gates every card keeps its own approval, so a path that is not lit stays approved.
  const decisionFor = (target, stage, cardId) => target?.gates ? decisionOn(target.frames[stage], cardId) : activeApproval(target?.frames[stage]);

  function stale(entry, seen = new Set()) {
    if (!entry || seen.has(entry)) return false;
    if (approvalAssetChanged(entry)) return true;
    seen.add(entry);
    return (entry.dependencies || []).some((dependency) => {
      const depBoard = data.boards.find((item) => item.id === dependency.boardId);
      if (!depBoard) return true;
      if (dependency.cardOnly) {
        const passed = depBoard.frames[dependency.stage]?.passed;
        if (passed?.cardId === dependency.cardId) {
          const result = gates.output(depBoard, dependency.stage);
          return result?.revisionId !== dependency.revisionId || stale(passed,seen);
        }
        return parentRevision(dependency)?.id !== dependency.revisionId;
      }
      const accepted = decisionFor(depBoard, dependency.stage, dependency.cardId);
      return !accepted || accepted.cardId !== dependency.cardId || accepted.revisionId !== dependency.revisionId || stale(accepted, seen);
    });
  }

  function locked(stage, target = board()) {
    if (target.gates) return false;
    const stages = stageKeys(target);
    const index = stages.indexOf(stage);
    const preceding = target.frames[stages[index - 1]];
    return index > 0 && !activeApproval(preceding) && !target.frames[stage].cards.length;
  }

  function focusBoard() {
    resetTools();
    if (cameraBoard === board().id) return;
    stopCamera();
    selectedByStage.clear();
    cameraBoard = board().id;
    view = board().viewport ? { ...board().viewport } : null;
    legacyView = view ? null : frame().viewport;
    viewportMoved = false;
  }

  function updateSave() {
    const display = host.querySelector('.sb-status');
    if (!display) return;
    const state = saveError ? 'error' : saving || pendingSave || unsaved() ? 'saving' : 'saved';
    display.dataset.state = state;
    display.innerHTML = state === 'error'
      ? button(saveError.conflict ? 'save-conflict' : 'save-retry', 'Retry', '', { css: 'sb-quiet' })
      : state === 'saving' ? 'Saving' : 'Saved';
  }

  // Board changes the server has not confirmed yet.
  const unsaved = () => !!data && JSON.stringify(data) !== JSON.stringify(committed);
  // Closing or reloading the page while changes are unsaved asks the browser to confirm.
  window.addEventListener('beforeunload', (event) => {
    if (!root.isConnected || !(saving || pendingSave || saveError || unsaved())) return;
    event.preventDefault();
    event.returnValue = '';
  });

  // Promises for callers that must not report success before the server has a change (3D reviews, cameras).
  let editSerial = 0;
  const persistWaiters = [];
  function persisted() {
    const serial = editSerial;
    if (!unsaved() && !saving && !pendingSave) return Promise.resolve();
    const waiting = new Promise((resolve, reject) => persistWaiters.push({ serial, resolve, reject }));
    // After a failed save nothing is queued: try again now so the caller gets an answer.
    if (saveError && !saving && !pendingSave) { saveError = null; void flushSave(); }
    return waiting;
  }
  function settleWaiters(savedSerial, error) {
    for (const waiter of [...persistWaiters]) {
      if (!error && waiter.serial > savedSerial) continue;
      persistWaiters.splice(persistWaiters.indexOf(waiter), 1);
      if (error) waiter.reject(new Error(`Not saved: ${error.message || 'Hoard could not save the board.'}`)); else waiter.resolve();
    }
  }

  function enqueueSave(delay = 120) {
    editSerial++;
    clearTimeout(pendingSave);
    saveError = null;
    pendingSave = setTimeout(() => { pendingSave = null; void flushSave(); }, delay);
    rememberLocal();
    updateSave();
  }

  function rememberLocal(clear = false) {
    try {
      if (clear) sessionStorage.removeItem(recoveryKey);
      else sessionStorage.setItem(recoveryKey, JSON.stringify({ revision: serverRevision, data }));
    } catch { /* The server can still persist the board when browser storage is full. */ }
  }

  async function postBoards(snapshot) {
    const response = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: serverRevision, data: snapshot }) });
    if (response.status === 409) {
      const conflict = new Error('This workspace changed in another tab.');
      conflict.conflict = true;
      throw conflict;
    }
    if (response.status === 423) {
      const { error } = await response.json();
      throw Object.assign(new Error(error), { locked: true });
    }
    if (!response.ok) throw new Error('Hoard could not save the board.');
    const result = await response.json();
    if (!Number.isInteger(result.revision)) throw new Error('Missing board revision.');
    return result.revision;
  }

  async function flushSave() {
    if (saving) { updateSave(); return; }
    if (!data || JSON.stringify(data) === JSON.stringify(committed)) { settleWaiters(editSerial); updateSave(); return; }
    saving = true;
    updateSave();
    const snapshot = duplicate(data);
    const serial = editSerial;
    try {
      serverRevision = await postBoards(snapshot);
      committed = snapshot;
      saveError = null;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(refreshPreviews, 1500);  // new 3D drafts are discovered after a save
      rememberLocal(JSON.stringify(data) === JSON.stringify(snapshot));
      settleWaiters(serial);
    } catch (error) {
      saveError = error;
      settleWaiters(serial, error);
    } finally {
      saving = false;
      updateSave();
      if (!saveError && JSON.stringify(data) !== JSON.stringify(committed)) void flushSave();
    }
  }

  function pushUndo(before) {
    undos.push(before);
    if (undos.length > 50) undos.shift();
    redos.length = 0;
  }

  function edit(change, message = '') {
    saveViewport();
    const before = duplicate(data);
    change();
    if (JSON.stringify(before) === JSON.stringify(data)) return;
    pushUndo(before);
    enqueueSave();
    render();
    if (message) announce(message, true);
  }

  function reverse(from = undos, to = redos) {
    if (!from.length) return;
    to.push(duplicate(data));
    const layout = data.map;
    // A running step is not a board edit: undo neither forgets it nor brings back a finished one.
    const flows = new Map(data.boards.map(b=>[b.id,b.flow]));
    const runs = new Map(phases().map(({ target, stage, phase }) => [`${target.id}/${stage}`, phase.run]));
    data = from.pop();
    for (const b of data.boards) {
      const flow = flows.get(b.id);
      if (flow && flow.path.every(id=>b.frames[id]) && (!flow.paired || b.control===flow.client)) b.flow = flow;
      else delete b.flow;
    }
    for (const { target, stage, phase } of phases()) {
      phase.run = runs.get(`${target.id}/${stage}`);
      if (!phase.run) delete phase.run;
    }
    // Navigating the map is independent of a draft's undo stack.
    if (layout) data.map = layout;
    selectedByStage.clear();
    selection = new Set();
    focusBoard();
    enqueueSave();
    render();
    announce(from === undos ? 'Board edit undone' : 'Board edit redone');
  }

  async function load() {
    host.innerHTML = '<div class="sb-loading"><h1>Loading boards…</h1></div>';
    try {
      const response = await fetch(ENDPOINT);
      if (!response.ok) throw new Error('Could not load boards');
      const result = await response.json();
      serverRevision = result.revision;
      data = Array.isArray(result.data?.boards) && result.data.boards.length ? result.data :
        demo ? demoProjects(() => sampleData().boards[0], STAGES, result.demoModels) : sampleData();
      cameraBoard = null;
      committed = duplicate(data);
      let recovered;
      try { recovered = JSON.parse(sessionStorage.getItem(recoveryKey)); } catch {}
      if (recovered?.revision === serverRevision && recovered.data?.boards?.length) {
        data = recovered.data;
        enqueueSave();
      }
      selection = new Set();
      focusBoard();
      render();
    } catch (error) {
      host.innerHTML = `<div class="sb-loading"><h1>${esc(error.message)}</h1>${button('load', 'Retry')}</div>`;
    }
  }

  function saveViewport() {
    if (!view || !viewportMoved || !data || cameraBoard !== board().id) return;
    board().viewport = { ...view };
    viewportMoved = false;
    enqueueSave(220);
  }

  function activate(stage) {
    if (!board().frames[stage] || locked(stage)) return;
    foldAnimation = !!board().frames[stage].collapsed;
    focusPhase(stage);
    frame().collapsed = false;
    overview = false;
    enqueueSave();
    render(true);
  }

  function renderMap(target = host) {
    disposeMap?.();
    disposeMap = mountMap(target, {
      boards:data.boards, project:board().sample ? 'Archtree' : project, stages:STAGES, recipes:RECIPES,
      layout:data.map || {}, preview, esc, status:'Saved', stale,
      newBoard:() => openNewBoard(),
      deleteBoard,
      addDemo: data.boards.some(item => item.walkthrough) ? null : () => {
        const example = sampleData().boards[0];
        example.id = uid();
        example.title += ' · Full demo';
        edit(() => data.boards.push(populateExample(example, STAGES)));
        const cover = coverPosition(host, example.id);
        showBoard(example.id);
        foldMap(host, cover);
        announce('Example approvals only. Review is still a draft.', true);
      },
      openBoard(id) {
        const cover = coverPosition(host, id);
        showBoard(id);
        foldMap(host, cover);
      },
      onChange(layout) {
        data.map = layout;
        enqueueSave(180);
      },
    });
    updateSave();
  }

  function deleteBoard(id, confirmed = false) {
    const target = data.boards.find(item => item.id === id);
    if (data.boards.length === 1) return announce('Keep at least one storyboard.');
    if (Object.values(target.frames).some(frameRunning)) return announce('A job is running on this storyboard. Wait for it or cancel it first.');
    const linked = data.boards.filter(item => item.parent?.boardId === id);
    if (linked.length && !confirmed) {
      modal({ title: `Delete ${target.title}?`, id: 'delete-board', description: 'Other storyboards were made from this one.',
        body: `<ul class="sb-impact">${linked.map(item => `<li><b>${esc(item.title)}</b></li>`).join('')}</ul><p>They keep their copy of the source, but will ask you to review the missing parent.</p>`,
        footer: submitButton('Delete anyway'),
        onSubmit() { closeDialog(); deleteBoard(id, true); } });
      return;
    }
    edit(() => {
      data.boards = data.boards.filter(item => item !== target);
      if (data.activeBoard === id) data.activeBoard = data.boards[0].id;
    }, `${target.title} deleted`);
    undoIfLocked();
  }

  // The server refuses to drop a locked asset. Bring the work back instead of leaving the save stuck.
  function undoIfLocked() {
    persisted().catch(error => {
      if (!saveError?.locked) return;
      reverse();
      redos.pop();
      announce(error.message);
    });
  }

  function removeGate(id) {
    gates.assertIdle(board());
    const {label} = detailsFor(id);
    edit(() => {
      gates.removeGate(board(), id);
      selection.clear();
      selectedByStage.clear();
      resetTools();
    }, `${label} removed. Gates keeps its work`);
    undoIfLocked();
  }

  function goToMap() {
    if (mapActive || !data) return;
    cancelArrow();
    stopCamera();
    saveViewport();
    resetTools();
    selection.clear();
    selectedByStage.clear();
    hand = listMode = overview = false;
    if (!viewport()) render();
    // Lay out the destination underneath the live board. Destroy the board
    // only when the last crease has returned to the project strip.
    mapActive = true;
    const mount = document.createElement('div');
    mount.style.cssText = 'display:flex;position:absolute;inset:0';
    host.append(mount);
    renderMap(mount);
    const cover = coverPosition(mount, board().id);
    const map = mount.querySelector('.hm');
    foldMap(host, cover, true);
    if (map.parentNode === mount) host.append(map);
    mount.remove();
    updateSave();
    cover?.tile.focus?.({preventScroll:true});
  }

  function showBoard(id) {
    if (!data.boards.some((entry) => entry.id === id)) return;
    saveViewport();
    leaveMap();
    data.activeBoard = id;
    overview = false;
    selection = new Set();
    focusBoard();
    enqueueSave();
    render();
  }

  // Job history is independent of board edits. Undo and deleting drafts do
  // not erase usage, and a retry is a separate job.
  let usageJobs = new Map();
  const boardJobs = () => [...usageJobs.values()].filter(job => job.board === board().id);
  function usageLabel() {
    const reported = boardJobs().filter(job => job.tokens);
    if (!reported.length) return 'Tokens';
    return `Tokens · ${reported.reduce((count, job) => count + tokenCount(job.tokens), 0).toLocaleString()}${reported.length < boardJobs().length ? ' (partial)' : ''}`;
  }
  function updateUsage(jobs) {
    if (!Array.isArray(jobs)) return;
    usageJobs = new Map(jobs.filter(job => job.launch || job.agent || job.tokens).map(({ id, board, stage, model, agent, status, created, tokens, request, messages }) =>
      [id, { board, stage, model, agent, status, created, tokens, request, messages }]));
    const label = host.querySelector('[data-sb-action="tokens"] span');
    if (label) label.textContent = usageLabel();
    const details = dialog.querySelector('[data-sb-usage]');
    if (dialog.open && details) details.innerHTML = usageMarkup();
  }
  function usageMarkup() {
    const jobs = boardJobs();
    if (!jobs.length) return '<p>No agent jobs recorded for this board yet.</p>';
    const reported = jobs.filter(job => job.tokens);
    const count = reported.reduce((total, job) => total + tokenCount(job.tokens), 0);
    const summary = reported.length ? `${count.toLocaleString()} new tokens${reported.length < jobs.length ? ' (partial)' : ''} · ${reported.length} of ${jobs.length} runs reported usage` : 'No token counts reported yet';
    return `<h3>${summary}</h3><p>New tokens only: cache reads, where an agent rereads its own conversation, are left out. Running totals can change. Runs without reported counts are excluded.</p>
      ${jobs.map(({stage, model, agent, status, created, tokens}) => {
        const name = [detailsFor(stage)?.label || board().removedGates?.find(item=>item.gate.id===stage)?.gate.label || stage, agent, model, dateLabel(created), status].filter(Boolean).join(' · ');
        const pending = status === 'queued' || status === 'working';
        return `<div class="sb-usage-row"><span>${esc(name)}</span>
          <strong>${tokens ? esc(tokenLabel(tokens)) : pending ? 'Waiting for usage' : 'Usage unavailable'}</strong>
          ${tokens ? `<small>${esc(tokenDetails(tokens))}</small>` : ''}</div>`;
      }).join('')}`;
  }
  function showUsage() {
    modal({ title: 'Board token usage', description: board().title, body: `<div data-sb-usage>${usageMarkup()}</div>` });
    void fetch('/api/jobs', { cache: 'no-store' }).then(response => response.ok ? response.json() : null)
      .then(result => updateUsage(result?.jobs)).catch(() => {});
  }

  // The stage can be off screen or folded while its job is running.
  function runBar(stage) {
    const run = board().frames[stage]?.run;
    if (!run) return '';
    const name = detailsFor(stage).label;
    const label = [run.agentName, run.card ? (board().gates ? `Alternate of ${name}` : `Revising ${name}`) : name].filter(Boolean).join(' · ');
    const action = { value: stage, css: 'sb-quiet' };
    return `<div class="sb-run-bar${run.error ? ' is-error' : ''}" data-run-stage="${esc(stage)}">
      ${run.error ? '' : '<i class="sb-spinner" aria-hidden="true"></i>'}
      ${button('stage', label, 'down', { ...action, title: `Show ${name}` })}
      ${run.error
        ? `<span role="alert" title="${esc(run.error)}">${esc(run.error)}</span>${button('watch-step','Log','list',action)}${button('retry-step','Retry','sparkle',action)}${button('dismiss-step','Dismiss','close',{...action, iconOnly:true})}`
        : `<span role="status" data-sb-live="${esc(run.job)}" data-short>${liveMarkup(run,true)}</span>${button('watch-step','Watch','list',action)}${button('cancel-step','Cancel','close',action)}`}
    </div>`;
  }

  function flowBar() {
    const target = board(), flow = target.flow;
    if (!flow) return target.runMessage ? `<div class="sb-run-bar"><span role="status">${esc(target.runMessage)}</span>${button('clear-run','Dismiss','close')}</div>` : '';
    const stage = flow.path[0];
    const next = flow.path.find(id=>gates.pauseAt(target,id,flow)) || flow.path.at(-1);
    const text = [flow.reason || 'Running', 'Next stop · '+detailsFor(next).label,
      flow.client && (flow.client+(flow.paired?' · MCP':' · CLI')),flow.budget+' jobs left'].filter(Boolean).join(' · ');
    return `<div class="sb-run-bar">${button('stage',detailsFor(stage).label,'down',{value:stage})}
      <span role="status">${esc(text)}</span>${frameRunning(target.frames[stage]) ? '' : button('flow-resume','Continue')}
      ${button('flow-stop','Stop run','close')}</div>`;
  }
  function suggestionBar({id,after,label,reason}) {
    const place = board().gates.find(g=>g.id===after)?.label;
    return `<div class="sb-run-bar sb-suggestion"><span role="status"><b>Suggested gate: ${esc(label)}</b>${place ? ' after '+esc(place) : ''}. ${esc(reason)}</span>
      ${button('accept-gate','Accept','check',{value:id})}${button('dismiss-gate','Dismiss','close',{value:id})}</div>`;
  }
  const frameRunning = f => f?.run && !f.run.error;
  function missingInput(stage,card) {
    const target = board();
    if (!target.gates) return '';
    if (target.parent && parentRevision(target.parent)?.id !== target.parent.revisionId) return 'Review the linked source first.';
    const lock = gates.blockedBy(target,stage,stale);
    if (lock) return 'Approve the current '+lock.label+' revision first. This gate is locked.';
    const refs = inputsFor(stage);
    if (refs.some(item=>stale(item.result) || assetChanged(item.revision) || liveRevision(item.revision).asset?.offline))
      return 'An input changed or is offline. Review it before continuing.';
    const source = (makesModel(stage) && activeRevision(card)) || refs[0]?.revision;
    const kind = detailsFor(stage).kind;
    if (kind === 'whitebox' && !source) return 'Choose a concept or import a blockout before starting Whitebox.';
    if (['geometry','materials','texturing','uv','skinning','animation','variants','sculpt','modular_kit','sockets','collision','optimization','gameplay','lighting'].includes(kind) && !isMesh(source) && !(kind==='geometry' && source && drawable(source)))
      return 'Choose a compatible model in an earlier gate or import one here.';
    return '';
  }
  // What a job was started from. The pins stay the job's own, so lighting another path meanwhile changes nothing.
  function sourceKey(stage,target,pins = inputsFor(stage,target).map(x=>x.pin)) {
    const ids = [...pins.filter(pin=>pin.boardId===target.id).map(pin=>pin.stage),stage];
    return JSON.stringify([target.brief, pins.map(pin=>[pin.boardId,pin.stage,pin.cardId,pin.revisionId,parentRevision(pin)?.id]), ids.map(id=>{
      const f = target.frames[id];
      return [f?.cards.filter(c=>c.kind==='note').map(c=>[c.id,c.private ? null : c.text]),f?.links];
    }),target.links]);
  }
  function pauseFlow(target,reason) {
    if (!target.flow) return;
    target.flow.reason = reason;
    enqueueSave();
    render();
  }
  function stopFlow(target,message) {
    const waiting = target.flow?.waiting || [];
    delete target.flow;
    target.runMessage = [message,...waiting].join(' · ');
  }
  function startFlow(options) {
    const b = board();
    if (b.flow || Object.values(b.frames).some(frameRunning)) throw Error('A job is already running on this board.');
    closeDialog();
    delete b.runMessage;
    b.flow = {...options,id:uid()};
    advance(b);
  }
  function finishGate(target) {
    const done = target.flow.path.shift();
    if (target.flow.path.length) return advance(target);
    stopFlow(target,'Run complete · '+detailsFor(done,target).label);
    enqueueSave();
    render();
  }
  function useModel() {
    const stage = activeStage();
    const ref = inheritedReference(stage);
    if (!ref || !isMesh(ref.revision)) throw Error('Choose a model from an earlier gate first.');
    const revision = duplicate(ref.revision);
    delete revision.snapshot;
    delete revision.jobId;
    createCandidates([{...revision,title:ref.title,kind:info().label+' review',dependencies:dependencies()}]);
    const f = frame();
    const card = f.cards.at(-1);
    if (revision.spatial3d) activeRevision(card).spatial3d = revision.spatial3d;
    f.pick = card.id;
    enqueueSave();
    render();
    return card;
  }
  function advance(target) {
    const flow = target.flow;
    if (!flow) return;
    if (target !== board() || mapActive || dialog.open || gesture) return pauseFlow(target,'Ready to continue');
    const stage = flow.path[0], f = target.frames[stage];
    if (frameRunning(f)) return;
    delete flow.reason;
    activate(stage);
    if (f.run?.error) return pauseFlow(target,'Job failed. Retry or stop the run.');
    const action = info().action;
    const wait = waitingFor(stage);
    if (wait && !activeApproval(f) && !candidates().length) {
      if (target.gates.find(g=>g.id===stage).locked) return pauseFlow(target,wait);
      (flow.waiting ??= []).push(info().label+' · '+wait);
      (flow.skip ??= []).push(stage);
      return finishGate(target);
    }
    if (flow.directed) {
      const {card, revision, note} = flow.directed;
      const source = card && candidates().find(item => item.id === card);
      if (card && (!source || activeRevision(source)?.id !== revision || !fitsPath(target, stage, source)))
        return pauseFlow(target, 'Select the requested source path or stop this run.');
      flow.reason = 'Assigned to ' + flow.client;
      void makeStep(stage, {card: source || null, note});
      return;
    }
    const drafts = candidates().filter(card => fitsPath(target, stage, card));
    let card = pickedCard() || (drafts.length === 1 ? drafts[0] : null);
    if (!card && drafts.length) return pauseFlow(target,'Choose one draft');
    if (!card && action === 'review') {
      const ref = inheritedReference(stage);
      if (!ref || !isMesh(ref.revision)) return pauseFlow(target,'Import a model to review');
      if (missingInput(stage)) return pauseFlow(target,missingInput(stage));
      card = useModel();
    }
    if (!card) {
      const pairedClip = flow.paired && gates.clipRequest(target,stage) && inputsFor(stage).length;
      if (!runsStep(stage) && !pairedClip) return pauseFlow(target,'Add a reference or a draft');
      const reason = missingInput(stage);
      if (reason) return pauseFlow(target,reason);
      if (!flow.budget) return pauseFlow(target,'Job limit reached. Stop and start another run to change the limit.');
      if (flow.paired) flow.reason = 'Assigned to '+flow.client;
      void makeStep(stage);
      return;
    }
    f.pick = card.id;
    const revision = activeRevision(card);
    const approved = activeApproval(f);
    if (target.parent && parentRevision(target.parent)?.id !== target.parent.revisionId)
      return pauseFlow(target,'Review the changed parent reference');
    const current = approved && !stale(approved) && approved.revisionId===revision.id && approved.cardId===card.id;
    if (current) { delete f.passed; return finishGate(target); }
    if (approved && stale(approved)) return pauseFlow(target,'Approved inputs changed. Review the draft.');
    if (revision.earlier || stale(revision) || assetChanged(revision) || liveRevision(revision).asset?.offline)
      return pauseFlow(target,'Source changed. Review the draft.');
    if (target.mode==='asset' && action==='generate' && !isMesh(revision))
      return pauseFlow(target,'Import a compatible mesh or approve this evidence manually.');
    if (revision.assessment?.passed === false) return pauseFlow(target,revision.assessment.summary);
    const needsEvidence = gates.measurements[info().kind] ? !revision.assessment?.passed :
      info().kind === 'lighting' ? !revision.lighting : action === 'review' && !revision.spatial3d;
    if (gates.pauseAt(target,stage,flow) || needsEvidence)
      return pauseFlow(target,action==='review' ? 'Inspect the model and record evidence' : 'Waiting for your review');
    f.passed = {automatic:true, cardId:card.id, revisionId:revision.id, dependencies:dependencies()};
    finishGate(target);
  }

  function recordMeasurement(card) {
    const kind = info().kind;
    const spec = gates.measurements[kind];
    const revision = activeRevision(card);
    const field = key=>`<label>${spec[key]} (${spec.unit})<input type="number" step="any" min="0" required name="${key}" value="${esc(revision.assessment?.[key] ?? (kind==='optimization' && key==='value' ? revision.modelStats?.triangles : '') ?? '')}"></label>`;
    modal({title:spec.title,description:'Use values measured in 3D Focus or a profiling capture. Blank values are unverified.',
      body:field('target')+field('value')+'<output data-verdict>Unverified</output>',
      footer:submitButton('Save evidence'),
      onSubmit(values) {
        const result = gates.assessment(kind,Number(values.get('target')),Number(values.get('value')));
        if (!result) throw Error('Enter a positive target and a non-negative measurement.');
        closeDialog();
        edit(()=>{
          const updated = {...personRevision(revision),assessment:result};
          card.revisions.push(updated);
          card.revisionId = updated.id;
          frame().pick = card.id;
        },result.summary);
        if (!result.passed && board().flow) pauseFlow(board(),result.summary);
      }});
    const form = dialog.querySelector('form');
    const show = ()=>{
      const result = gates.assessment(kind,form.elements.target.valueAsNumber,form.elements.value.valueAsNumber);
      dialog.querySelector('[data-verdict]').textContent = result?.summary || 'Unverified';
    };
    form.addEventListener('input',show);
    show();
  }

  function linkedBoards(card,stage) {
    const children = data.boards.filter(b=>b.parent?.boardId===board().id && b.parent.stage===stage && b.parent.cardId===card.id);
    return children.map(child=>{
      const gate = child.gates?.at(-1)?.id || child.stage;
      const result = gates.output(child,gate);
      const status = child.parent.revisionId !== card.revisionId ? 'Source changed' :
        child.flow ? 'In progress' : result ? 'Result ready' : 'Draft';
      const source = card.revisions.findIndex(r=>r.id===child.parent.revisionId)+1;
      const label = child.title+' · '+(gates.modes[child.mode] || 'Board')+' · v'+source+' · '+status;
      return button('open-board',label,'arrow',{value:child.id,css:'sb-quiet'});
    }).join('');
  }


  function clipCues(card) {
    const rev = activeRevision(card);
    const cues = duplicate(rev.cues || []);
    modal({title:'Playback and cues',description:'Loop a clip and mark contacts, impacts or effect triggers.',
      body:`<video class="sb-cue-clip" src="${esc(safeURL(rev.url))}" controls loop playsinline></video>
        <div class="sb-inline"><label>Speed<select name="speed"><option>1</option><option>0.5</option><option>0.25</option><option>2</option></select></label>
        <label>Cue<input type="text" name="label" maxlength="80"></label><button type="button" class="sb-btn" data-mark>Mark time</button></div><div data-cues></div>`,
      footer:submitButton('Save revision'),onSubmit() {
        closeDialog();
        edit(()=>{
          const updated = {...personRevision(rev),cues};
          card.revisions.push(updated);
          card.revisionId = updated.id;
        },'Saved clip markers');
      }});
    const video = dialog.querySelector('video');
    const label = dialog.querySelector('[name=label]');
    const list = dialog.querySelector('[data-cues]');
    function paint() {
      list.replaceChildren();
      cues.forEach((cue,i)=>{
        const jump = document.createElement('button'), remove = document.createElement('button');
        jump.type = remove.type = 'button';
        jump.className = remove.className = 'sb-btn';
        jump.textContent = cue.time+' s · '+cue.label;
        remove.textContent = 'Remove';
        jump.onclick = ()=>{video.currentTime=cue.time;video.pause();};
        remove.onclick = ()=>{cues.splice(i,1);paint();};
        const row = document.createElement('div');
        row.append(jump,remove);
        list.append(row);
      });
    }
    dialog.querySelector('[name=speed]').onchange = e=>{video.playbackRate=Number(e.target.value);};
    dialog.querySelector('[data-mark]').onclick = ()=>{
      if (!label.value.trim()) return label.focus();
      cues.push({time:Number(video.currentTime.toFixed(3)),label:label.value.trim()});
      cues.sort((a,b)=>a.time-b.time);
      label.value='';
      paint();
    };
    paint();
  }


  function menuBar() {
    const compact = { css: 'sb-quiet', compact: true };
    return `<header class="sb-command" aria-label="Storyboard tools"><div class="sb-actions">
      ${button('library', 'Library', 'library', compact)}${button('note', 'Note', 'plus', compact)}${button('undo', 'Undo', 'undo', { ...compact, disabled: !undos.length })}${button('redo', 'Redo', 'redo', { css: 'sb-quiet', iconOnly: true, disabled: !redos.length })}
      ${button('overview', 'History', 'history', { ...compact, pressed: overview })}
      ${gates.modeFor(board().recipe) ? button('gates','Gates','list',compact) : ''}
      ${board().gates && !board().flow ? button('gate-run','Run…','sparkle',compact) : ''}<button type="button" class="sb-btn sb-quiet sb-help" data-sb-action="help" title="Canvas shortcuts" aria-label="Canvas shortcuts">?</button>
      </div><div class="sb-actions">${button('tokens', usageLabel(), '', { css:'sb-quiet', title:'View token usage for this board' })}<span class="sb-status" role="status"></span>
      ${button('map', 'Fold to map', 'map', {css:'sb-quiet sb-map-back'})}</div></header>${flowBar()}${(board().suggestedGates || []).map(suggestionBar).join('')}${stageKeys(board()).map(runBar).join('')}`;
  }

  // The exact prompt behind the version on show. The job keeps it, so older versions have it too.
  // A version that a person saved, like a 3D review, shows the prompt of the version it came from.
  function promptSticker(card, revision) {
    let made = revision;
    while (made && !made.jobId) made = card.revisions.find(r => r.id === made.parent);
    const { request: text, messages = [] } = usageJobs.get(made?.jobId) || {};
    if (!text) return '';
    // What the person asked for comes first. The gate's own prompt is the same on every version.
    const [standard, change] = text.split(/\n\n(?=Change this: )/);
    const asked = [change, ...messages.map(message => `Sent while it worked: ${message}`)].filter(Boolean);
    const toggle = `<button type="button" data-sb-action="toggle-prompt" data-sb-value="${esc(card.id)}" aria-expanded="${!!card.promptOpen}" title="${card.promptOpen ? 'Fold the prompt away' : 'Show the prompt behind this version'}">Prompt${card.promptOpen ? icon('close', 13) : ''}</button>`;
    return `<aside class="sb-prompt${card.promptOpen ? ' is-open' : ''}">${toggle}${card.promptOpen ? `<div class="sb-prompt-text" tabindex="0" aria-label="Prompt for ${esc(card.caption)}">${asked.length ? `<strong>${esc(asked.join('\n\n'))}</strong>` : ''}${esc(standard)}</div>` : ''}</aside>`;
  }

  function cardMarkup(card, stage) {
    const source = board().frames[stage];
    const chosen = source.pick === card.id;
    const selected = stageSelection(stage).has(card.id);
    const accepted = decisionFor(board(), stage, card.id);
    const approved = accepted?.cardId === card.id && accepted.revisionId === card.revisionId;
    const revision = liveRevision(activeRevision(card));
    const online = !revision?.asset?.offline;
    const archived = revision?.asset?.archived;
    const css = `sb-card${selected ? ' is-selected' : ''}${chosen ? ' is-picked' : ''}${approved ? ' is-approved' : ''}${branchOf(source, card) ? ' is-alternative' : ''}${board().gates && offPath(board(), stage, card) ? ' is-off-path' : ''}`;
    const resize = selected && stageSelection(stage).size === 1 ?
      ['nw','ne','se','sw'].map(dir => `<span data-resize="${dir}" class="sb-resize" title="Drag to resize · Shift keeps proportions"></span>`).join('') : '';
    const open = `<article class="${css}${card.kind === 'note' ? ' sb-note' : ''}" style="${position(card)}${card.kind === 'note' ? ';height:'+Number(card.h || 150)+'px' : ''}" data-sb-card="${esc(card.id)}" tabindex="0" aria-label="${esc(card.caption)}${chosen ? ', preferred' : ''}${approved ? (stale(accepted) ? ', needs review' : ', approved') : ''}">`;
    if (card.kind === 'note') {
      return `${open}<span class="sb-note-kicker">${esc(card.caption || 'Note')}</span><textarea class="sb-note-body" aria-label="Note text" placeholder="Write a note…" maxlength="1200" tabindex="-1">${esc(card.text || '')}</textarea>${card.pin ? `<span class="sb-pin">${icon('pin', 12)}${esc(source.cards.find(item => item.id === card.pin.cardId)?.caption || 'Pinned revision')}${card.pin.from ? ` · from v${Number(card.pin.from.version) || '?'} of the source` : ''}</span>` : ''}${resize}${arrowHandle}</article>`;
    }
    const run = source.run?.card === card.id ? source.run : null;
    const activity = !run ? '' : run.error
      ? `<div class="sb-revising is-error" role="alert" title="${esc(run.error)}"><strong>${board().gates ? 'Alternate' : 'Revision'} failed</strong><span>${esc(run.error)}</span></div>`
      : `<div class="sb-revising" role="status"><i class="sb-spinner" aria-hidden="true"></i><strong>${board().gates ? 'Making an alternate' : 'Revising'}</strong><span data-sb-live="${esc(run.job)}" data-short>${liveMarkup(run, true)}</span></div>`;
    const engineNote = board().gates && ['integration','anim_integration','vfx_integration','in_game','optimization','collision'].includes(detailsFor(stage).kind) && !revision.unreal
      ? '<span class="sb-chip sb-amber">Not checked in Unreal</span>' : '';
    const missing = gates.missingParts(board(), revision, source);
    const missingNote = missing.length ? `<span class="sb-chip sb-amber sb-missing" title="${esc(`In the model this was made from, but missing or renamed here: ${missing.join(', ')}`)}">${missing.length > 1 ? `${missing.length} parts missing` : `Missing: ${esc(missing[0])}`}</span>` : '';
    const chip = approved ? (stale(accepted) ? '<span class="sb-chip sb-amber">Needs review</span>' : '<span class="sb-chip sb-mint">Approved</span>') : chosen ? '<span class="sb-chip sb-mint">Pick</span>' : '<span></span>';
    return `${open}${preview(revision, { label: card.caption, height: Number(card.h) || 155 })}${activity}<div class="sb-overlays">${chip}${engineNote}${!online ? '<span class="sb-chip">Offline</span>' : archived ? '<span class="sb-chip">Archived</span>' : revision?.earlier ? '<span class="sb-chip sb-amber">Earlier brief</span>' : modelURL(revision) ? `${moves(revision) ? `<button type="button" class="sb-chip sb-3d" data-sb-action="play-card" data-sb-value="${esc(card.id)}" title="Play the movement, or bend the bones of a rig, on this card">Play</button>` : ''}<button type="button" class="sb-chip sb-3d" data-sb-action="focus3d" data-sb-value="${esc(card.id)}" title="Inspect parts in 3D Focus">3D · Parts</button>` : ''}${missingNote}</div><div class="sb-caption">
      ${branchOf(source, card) ? `<span class="sb-option is-branch" title="${esc(laneLabel(source, card))}">${esc(branchOf(source, card).letter)}</span>` : card.option ? `<span class="sb-option">${esc(card.option)}</span>` : ''}<div><span class="sb-card-name">${esc(card.caption)}</span><span class="sb-card-type">${esc(revision?.kind || 'Draft')}${card.revisions.length > 1 ? ` · v${card.revisions.findIndex(r => r.id === revision.id) + 1}` : ''}</span></div></div>${promptSticker(card, revision)}${resize}${arrowHandle}</article>`;
  }

  function listMarkup(stage) {
    const source = board().frames[stage];
    return `<div class="sb-list"><div>${source.cards.map((card) => `<button type="button" class="sb-list-row${stageSelection(stage).has(card.id) ? ' is-selected' : ''}" data-sb-action="select-list" data-sb-value="${esc(card.id)}">${preview(activeRevision(card), { fallback: card.kind === 'note' ? 'Note' : undefined })}<span class="sb-list-title"><strong>${esc(card.caption)}</strong><span class="sb-card-type">${esc(card.kind === 'note' ? card.text : activeRevision(card)?.kind || 'Draft')}</span></span>${source.pick === card.id ? '<span class="sb-chip sb-mint">Pick</span>' : ''}</button>`).join('')}</div></div>`;
  }

  function parentRevision(parent) {
    const target = data.boards.find(b => b.id === parent.boardId);
    const source = target?.frames[parent.stage];
    const accepted = decisionFor(target, parent.stage, parent.cardId);
    if (accepted?.cardId === parent.cardId) return accepted.snapshot.revision;
    return activeRevision(source?.cards.find(card => card.id === parent.cardId));
  }

  function reviewParent() {
    const parent = board().parent;
    const updated = parentRevision(parent);
    const original = inheritedReference(stageKeys(board())[0]);
    modal({title:'Parent reference changed',
      description:'Existing approvals stay in history. Review this board again after updating the reference.',
      body:`<p>Previously linked</p>${preview(original?.revision,{height:150})}${updated ? '<p>Current parent</p>'+preview(updated,{height:150}) : '<p>The parent card is missing. Restore it on the parent board to reconnect.</p>'}`,
      footer:button('open-inherited','Open parent','arrow',{value:parent.boardId+':'+parent.stage}) +
        (updated ? submitButton('Use current parent') : ''),
      onSubmit() {
        if (!updated) return;
        closeDialog();
        edit(() => {
          parent.revisionId = updated.id;
          parent.snapshot = duplicate(updated);
          board().stage = stageKeys(board())[0];
          frame().collapsed = false;
          selection = new Set();
          focusBoard();
        }, 'Parent reference updated');
      }});
  }

  function inheritedReference(stage = activeStage()) {
    const target = board();
    if (target.gates) return inputsFor(stage,target)[0];
    const parent = target.parent;
    if (parent && stage === stageKeys(target)[0]) {
      const shot = data.boards.find((b) => b.id === parent.boardId)?.frames[parent.stage];
      const card = shot?.cards.find((item) => item.id === parent.cardId);
      const revision = card?.revisions?.find((item) => item.id === parent.revisionId) || parent.snapshot;
      return revision ? { title: card?.caption || revision.title, revision, boardId: parent.boardId, stage: parent.stage } : null;
    }
    const prev = stageKeys(target)[stageKeys(target).indexOf(stage) - 1];
    const accepted = activeApproval(target.frames[prev]);
    return accepted ? { title: accepted.snapshot.caption, revision: accepted.snapshot.revision, boardId: target.id, stage: prev } : null;
  }

  const runsStep = (stage) => !!stage && typeof runAgent === 'function' && (board().gates ? detailsFor(stage)?.action === 'generate' : canMake(stage));
  // Every gate can start a job by hand. A run still only generates models and leaves the checks to a person.
  const canStart = (stage) => runsStep(stage) || (!!stage && typeof runAgent === 'function' && !!board().gates);
  const stepEmpty = (stage) => !board().frames[stage].cards.some((card) => card.kind !== 'note');

  // The person's choice for each step, kept in this browser. By default Hoard parts make the quick whitebox,
  // and Blender polishes those same parts in the later steps once Hoard finds it.
  const BUILD_KEY = 'hoardBuildWith';
  let blenderFound = false, unrealLive = false;
  function waitingFor(stage) {
    if (!board().gates) return '';
    return gates.waitingFor(detailsFor(stage).kind,blenderFound,unrealLive);
  }
  // Clips and lit pictures have to be rendered. A paired client may bring its own tool for that.
  function cannotStart(stage) {
    const wait = waitingFor(stage);
    if (wait || blenderFound || !board().gates) return wait;
    const {kind} = detailsFor(stage);
    return kind === 'lighting' || (kind !== 'rig' && gates.clipRequest(board(),stage)) ? 'Waiting for Blender' : '';
  }
  const makesModel = (stage) => !board().gates || detailsFor(stage).makesModel;
  function buildWith(stage) {
    let choice = null;
    try { choice = localStorage.getItem(`${BUILD_KEY}.${stage}`); } catch { /* Uses the default. */ }
    if (choice === 'hoard' && makesModel(stage)) return '';
    if (choice === 'python') return 'python';
    if (!choice && (detailsFor(stage)?.kind || stage) === 'whitebox') return '';
    return blenderFound ? 'blender' : 'python';
  }
  function buildChoice(stage) {
    const value = buildWith(stage);
    return `<label class="sb-build">Build with<select data-sb-build="${stage}">
      <option value="blender"${value==='blender' ? ' selected' : ''}${blenderFound ? '' : ' disabled'}>Blender${blenderFound ? '' : ' (not found)'}</option>
      <option value="python"${value==='python' ? ' selected' : ''}>Python script</option>
      ${makesModel(stage) ? `<option value="hoard"${!value ? ' selected' : ''}>Hoard parts</option>` : ''}</select>
      <small data-build-notice${value==='python' ? '' : ' hidden'}>The agent runs local code with your account’s permissions.</small></label>`;
  }
  function runFields(stage, revise = false) {
    const gate = board().gates?.find(g => g.id === stage);
    return stepFields({gate, revise, buildChoice: buildChoice(stage)});
  }
  function chooseBuild(event) {
    if (!event.target.matches?.('[data-sb-build]')) return;
    const warning = event.target.parentElement.querySelector('[data-build-notice]');
    if (warning) warning.hidden = event.target.value !== 'python';
    try { localStorage.setItem(`${BUILD_KEY}.${event.target.dataset.sbBuild}`, event.target.value); } catch { /* Uses the default. */ }
  }

  // What each run is doing now, by job. It comes from the server and is never saved on the board.
  const live = new Map();
  let answering = true;
  const clock = (run) => {
    const seconds = Math.max(0, Math.round((Date.now() - Date.parse(run.started)) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  function runState(run) {
    const { progress, status } = live.get(run.job) || {};
    if (!answering) return 'Hoard is not answering. Check that it is running.';
    // Every run is queued for a moment. Hoard makes one at a time, so a longer wait means another is running.
    if (status === 'queued' && run.paired) return 'Waiting for the paired client to claim this job';
    if (status === 'queued' && Date.now() - Date.parse(run.started) > 5000) return 'Waiting for another run to finish';
    if (status === 'queued') return 'Queued';
    if (status === 'ready') return 'Updating preview';
    if (run.paired && live.get(run.job)?.reviewStatus) return live.get(run.job).reviewStatus;
    if (!progress) return status === 'working' ? 'Working' : 'Starting';
    return progress.idle < 30 ? 'Working' : `No activity for ${progress.idle} s`;
  }
  function liveMarkup(run, short) {
    const { progress, shot } = live.get(run.job) || {};
    const lines = progress?.lines || [];
    if (short) {
      const state = runState(run);
      const detail = state === 'Working' ? lines.at(-1)?.text : '';
      const tokens = usageJobs.get(run.job)?.tokens;
      return `${clock(run)} · ${esc(state)}${tokens ? ' · ' + esc(tokenLabel(tokens)) : ''}${detail ? ' · ' + esc(detail) : ''}`;
    }
    return `<div class="sb-live-state${runState(run) === 'Working' ? ' is-working' : ''}${answering ? '' : ' is-stopped'}"><span>${esc(runState(run))}</span><span>${clock(run)}</span></div>${shot?.url ? `<img src="${shot.url}" alt="The model so far">` : ''}<ol>${lines.slice(-4).map((line) => `<li>${esc(line.text)}</li>`).join('')}</ol>`;
  }
  function paintRuns() {
    for (const { phase: { run } } of phases()) {
      for (const element of run && !run.error ? root.querySelectorAll(`[data-sb-live="${run.job}"]`) : []) element.innerHTML = liveMarkup(run, 'short' in element.dataset);
    }
  }
  // The run whose live view is open. It stays open on other boards and after the run ends.
  let watched = null;
  const watchedPhase = () => phases().find(({ phase: { run } }) => run?.job === watched.job);
  async function refreshWatch() {
    const current = watched;
    if (!current) return;
    const result = await fetch(`/api/jobs/${current.job}/log`, { cache: 'no-store' }).then((response) => response.ok ? response.json() : null).catch(() => null);
    if (watched !== current) return;
    if (result?.lines?.length) current.lines = result.lines;
    current.listening = !!result?.listening;
    const run = watchedPhase()?.phase.run, tokens = usageJobs.get(current.job)?.tokens;
    const working = !!run && !run.error;
    paintWatch(watchPanel, { working, listening: current.listening, lines: current.lines, picture: live.get(current.job)?.shot?.url,
      state: [working ? `${clock(run)} · ${runState(run)}` : run ? run.error : current.cancelled ? 'Cancelled' : 'Finished', tokens && tokenLabel(tokens)].filter(Boolean).join(' · ') }, { esc });
  }
  async function watchStep(stage) {
    const { run } = board().frames[stage];
    if (!run?.job) return;
    watched = { job: run.job, lines: [] };
    openWatch(watchPanel, [detailsFor(stage).label, run.agentName].filter(Boolean).join(' · '), { button, esc, send: tellAgent });
    await refreshWatch();
  }
  async function tellAgent(text) {
    try {
      const response = await fetch(`/api/jobs/${watched.job}/message`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      if (!response.ok) throw new Error((await response.json()).error);
      await refreshWatch();
      return true;
    } catch (error) { announce(error.message || 'The message was not sent.'); }
  }
  // One card at a time shows its model moving. A redraw replaces the cards, so the picture is put back on its card.
  let playing = null;
  function placePlaying() {
    if (!playing) return;
    const card = mapActive ? null : host.querySelector(`[data-sb-card="${CSS.escape(playing.card)}"]`);
    const current = Object.values(board().frames).flatMap((source) => source.cards).find((entry) => entry.id === playing.card);
    if (!card || current?.revisionId !== playing.revision) return stopPlaying();
    card.querySelector('.sb-preview').append(playing.canvas);
    card.querySelector('[data-sb-action="play-card"]').textContent = 'Stop';
  }
  function stopPlaying() {
    playing?.stop?.();
    playing?.canvas.remove();
    const chip = playing && host.querySelector(`[data-sb-action="play-card"][data-sb-value="${CSS.escape(playing.card)}"]`);
    if (chip) chip.textContent = 'Play';
    playing = null;
  }
  // The last picked walk on the board plays without a click, until a person stops it.
  const noAutoplay = new Set();  // revisions that were stopped, or turned out to have no clip
  function autoplay() {
    if (playing || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const cards = Object.values(board().frames).flatMap((source) => source.cards);
    const card = [...host.querySelectorAll('.sb-card.is-picked [data-sb-action="play-card"]')].reverse()
      .map((chip) => cards.find((entry) => entry.id === chip.dataset.sbValue))
      .find((entry) => {
        const { id, modelStats: { clips } } = activeRevision(entry);
        return !noAutoplay.has(id) && (!clips || clips.length);  // older checks did not list clips, so those are tried once
      });
    if (card) void playCard(card, true);
  }
  async function playCard(card, auto = false) {
    const again = playing?.card === card.id;
    const revision = activeRevision(card);
    stopPlaying();
    if (again) { noAutoplay.add(revision.id); return; }
    const mine = playing = { card: card.id, revision: revision.id, canvas: document.createElement('canvas') };
    placePlaying();
    try {
      const { playModel } = await loadLive3d();
      const stop = await playModel(modelURL(liveRevision(revision)), mine.canvas, revision.lighting, auto);
      if (playing === mine) mine.stop = stop;
      else stop();
    } catch (error) {
      if (playing !== mine) return;
      stopPlaying();
      if (auto) noAutoplay.add(revision.id);
      else announce(error.message || 'This model could not be played.');
    }
  }
  async function shootModel(id, version) {
    const entry = live.get(id);
    if (entry.shot?.version === version) return;
    const previous = entry.shot?.url;
    entry.shot = { version, url: previous };
    try {
      const { modelSnapshot } = await loadLive3d();
      const url = URL.createObjectURL(await modelSnapshot(`/api/jobs/${id}/live.glb?v=${version}`, 720, 405));
      if (live.get(id) !== entry) { URL.revokeObjectURL(url); return; }
      entry.shot.url = url;
      if (previous) URL.revokeObjectURL(previous);
      paintRuns();
    } catch { /* The next version is tried again. */ }
  }

  // Lower case inside a sentence, but UVs and QA stay as written.
  const inline = (label) => /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;
  function stepMarkup(stage) {
    const { run } = board().frames[stage];
    const label = inline(detailsFor(stage).label);
    const verb = detailsFor(stage).verb || 'Make';
    const wait = cannotStart(stage);
    const working = run && !run.error;
    const by = run?.agentName ? ` · ${run.agentName}` : '';
    const copy = working ? 'It runs until it is done or you cancel it. You can keep working on the board.'
      : run ? run.error : wait ? `${wait}. You can add your own file or ask an agent that has its own tools.` : 'Uses the selected inputs, shared notes and arrows.';
    return `<div class="sb-dropzone is-step${run ? ' has-run' : ''}"><div class="sb-empty"><div class="sb-empty-icon">${working ? '<span class="sb-spinner"></span>' : icon('sparkle', 23)}</div><h2${working ? ' role="status"' : ''}>${working ? `${verb === 'Check' ? 'Checking' : 'Making'} ${esc(label)}${esc(by)}` : run ? `The ${esc(label)} job stopped` : `${verb} the ${esc(label)}`}</h2><p>${esc(copy)}</p>${working ? `<div class="sb-live" data-sb-live="${esc(run.job)}">${liveMarkup(run)}</div>` : board().gates ? '' : buildChoice(stage)}<div class="sb-inline">${working ? button('watch-step', 'Watch', 'list', { value: stage, css: 'sb-primary' }) + button('cancel-step', 'Cancel', 'close', { value: stage })
      : wait ? button('upload', 'Use my own file', 'upload', { css: 'sb-primary' }) + button('agent', 'Ask agent', 'sparkle')
      : button(run ? 'retry-step' : 'open-step', run ? 'Retry' : `${verb} ${label}`, 'sparkle', { css: 'sb-primary', value: stage }) + button('upload', 'Use my own file', 'upload', { css: 'sb-quiet' })}</div></div></div>`;
  }

  function emptyMarkup(stage) {
    if (board().frames[stage].cards.length) return '';
    if (stage === 'review') return `<div class="sb-dropzone"><div class="sb-empty"><div class="sb-empty-icon">${icon('check', 23)}</div><h2>Review draft handoff</h2><p>Inspect the saved decisions and export the review manifest.</p>${button('review', 'Open review', 'arrow', { css: 'sb-primary' })}</div></div>`;
    if (canStart(stage)) return stepMarkup(stage);
    const title = detailsFor(stage).empty;
    const copy = stage === 'concept' ? 'Drop a library asset or attach a local image to start exploring.' : 'Drop a file or select a draft from the library.';
    return `<div class="sb-dropzone"><div class="sb-empty"><div class="sb-empty-icon">${icon(stage === 'concept' ? 'image' : 'cube', 23)}</div><h2>${esc(title)}</h2><p>${esc(copy)}</p><div class="sb-inline">${button('upload', detailsFor(stage).add, 'upload', { css: 'sb-primary' })}${button('agent', 'Ask agent', 'sparkle')}</div></div></div>`;
  }

  function zoomMarkup() {
    return `<div class="sb-nav" aria-label="Canvas view">${button('hand', 'Hand tool', 'hand', { css: 'sb-quiet', iconOnly: true, pressed: hand })}<span class="sb-separator"></span>${button('zoom-out', 'Zoom out', 'minus', { css: 'sb-quiet', iconOnly: true })}<span class="sb-zoom">100%</span>${button('zoom-in', 'Zoom in', 'plus', { css: 'sb-quiet', iconOnly: true })}${button('fit', 'Fit to view', 'expand', { css: 'sb-quiet', iconOnly: true })}<span class="sb-separator"></span>${button('fit-all', 'Fit all', '', {css:'sb-quiet'})}${button('list', 'List view', 'list', { css: 'sb-quiet', iconOnly: true, pressed: listMode })}</div>`;
  }

  function footerMarkup(stage) {
    const target = board();
    const source = target.frames[stage];
    const chosen = source.cards.find(card => card.id === source.pick);
    const revision = activeRevision(chosen);
    const chosenIds = stageSelection(stage);
    const next = stageKeys(target)[stageKeys(target).indexOf(stage) + 1];
    const selected = source.cards.filter(card => chosenIds.has(card.id));
    const newPick = selected.length === 1 && selected[0].kind !== 'note' && selected[0].id !== source.pick ? selected[0] : null;
    const count = source.cards.filter(card => card.kind !== 'note').length;
    const noun = stage === 'concept' ? 'concept' : 'draft';
    const label = runsStep(next) && !stepEmpty(next) ? `Approve & open ${detailsFor(next).label.toLowerCase()}`
      : stage === 'concept' && next === 'whitebox' ? 'Open whitebox'
      : runsStep(next) ? `Approve & generate ${detailsFor(next).label.toLowerCase()}` : detailsFor(stage).accept;
    const approved = activeApproval(source);
    const current = approved && !stale(approved) && approved.revisionId === revision?.id && approved.cardId === source.pick;
    const olderPinned = approved && !current;
    const hasMissing = !!revision && detailsFor(stage).checks.some((check) => !source.evidence[revision.id]?.[check]);
    let progress = stage === 'review' ? button('review', 'Open review', 'arrow', { css: 'sb-primary' }) : '';
    if (target.gates && count && stage !== 'review') {
      const queued = target.flow?.path[0] === stage;
      progress = revision && (!current || queued)
        ? button('approval',queued ? 'Approve & continue' : detailsFor(stage).accept,'check',{css:'sb-primary'})
        : current ? '<span class="sb-chip sb-mint">Approved</span>' : '<span class="sb-progress-reason">Choose a card to continue.</span>';
    }
    else if (current) progress = next ? button(!target.gates && runsStep(next) && stepEmpty(next) ? 'open-step' : 'stage', `Open ${detailsFor(next).label.toLowerCase()}`, 'down', { css: 'sb-primary', value: next }) : '<span class="sb-chip sb-mint">Approved</span>';
    else if (count && stage !== 'review') {
      progress = revision ? button('approval', label, 'down', { css: 'sb-primary' }) : '<span class="sb-progress-reason">Choose a card to continue.</span>';
      if (olderPinned) progress = `<span class="sb-progress-reason">${stale(approved) ? 'Approved inputs changed.' : 'Earlier approval is pinned.'}</span>${progress}`;
      else if (hasMissing) progress = `<span class="sb-progress-reason">Required checks are missing.</span>${progress}`;
    }
    if (selected.length > 1 && stage !== 'review' && !current) {
      progress = '<span class="sb-progress-reason">Select one draft to review.</span>';
    }
    if (newPick && stage !== 'review') progress = button('pick', stage === 'concept' ? 'Choose this concept' : 'Choose this draft', 'check', { css: 'sb-primary', value: newPick.id });
    const single = selected.length === 1 ? selected[0] : null;
    const compact = {css:'sb-quiet', compact:true};
    const tools = [];
    if (single && single.kind !== 'note' && target.gates) {
      tools.push(linkedBoards(single,stage));
      if (target.mode === 'asset' && isMesh(activeRevision(single))) {
        tools.push(button('link-animation','Animation','plus',{...compact,value:single.id}),
          button('link-effect','VFX','plus',{...compact,value:single.id}));
      }
      if (target.mode === 'animation_layered') tools.push(button('link-effect','VFX','plus',{...compact,value:single.id}));
      if (matchMedia(activeRevision(single)?.url || '',/\.(mp4|webm)$/i))
        tools.push(button('clip-cues','Cues','film',{...compact,value:single.id}));
    }
    if (single) tools.push(button('card',single.kind === 'note' ? 'Note settings' : 'Details','dots',{...compact,value:single.id}));
    if (!listMode && selected.length > 1) tools.push(button('group','Frame','group',compact));
    const alternate = target.gates && canStart(stage) && !cannotStart(stage) && selected.length === 1;
    if (!listMode && stage !== 'review' && !alternate && selected.some(card => card.kind !== 'note')) tools.push(button('alternative','Alternative','branch',{...compact, title:'Create a tracked alternative (Ctrl or Cmd + D)'}));
    else if (!listMode && stage !== 'review' && !selected.length && count) tools.push(button('alternative','Alternative layout','branch',{...compact, title:'Branch this phase into an alternative layout'}));
    if (selected.length === 2 && selected.every(card => card.kind !== 'note')) tools.push(button('compare','Compare','compare',compact));
    const selectedDrafts = selected.filter(card => card.kind !== 'note');
    if (stage !== 'review' && selectedDrafts.length && source.branches?.length && new Set(selectedDrafts.map(card => laneOf(source, card))).size === 1) {
      const fromMain = laneOf(source, selectedDrafts[0]) === MAIN;
      tools.push(button('replace-main', fromMain ? 'Replace in alternative' : 'Replace in Main','check',{...compact, title: fromMain ? 'Swap these cards into an alternative. The cards they replace move to Main.' : 'Swap these cards into the main direction, or another lane. The cards they replace move to this lane.'}));
    }
    if (selected.length) tools.push(button('remove','Remove from board','close',{css:'sb-quiet sb-danger',iconOnly:true}));
    if (approved && !current && stage !== 'review') {
      tools.push(button('history','Approved version','history',compact));
    }
    const metric = gates.measurements[detailsFor(stage).kind];
    if (metric && (single || chosen)?.kind !== 'note' && (single || chosen)) {
      const item = single || chosen;
      const result = activeRevision(item)?.assessment;
      tools.push(button('measure-gate',result?.summary || metric.title+' · Unverified','',
        {value:item.id,css:result?.passed===false?'sb-warning':'sb-quiet'}));
    }
    const blocked = stage !== 'review' && count && !newPick && earlierBlocker(stage);
    if (blocked) progress = button('stage',`Review ${detailsFor(blocked).label}`,'history',{value:blocked,css:'sb-warning'});
    if (target.parent && parentRevision(target.parent)?.id !== target.parent.revisionId) {
      progress = button('review-parent','Review parent reference','history',{css:'sb-warning'});
    }
    if (canStart(stage) && !cannotStart(stage) && !count && source.cards.length && !source.run) {
      // Notes remain on the canvas after removing the last draft.
      progress = button('open-step', `${detailsFor(stage).verb || 'Make'} ${inline(detailsFor(stage).label)}`, 'sparkle', { value: stage, css: 'sb-primary' });
    }
    if (target.gates && count && !source.pick && !selected.length && canStart(stage) && !cannotStart(stage) && !source.run &&
        !source.cards.some(card => card.kind !== 'note' && fitsPath(target, stage, card))) {
      progress = button('open-step', `${detailsFor(stage).verb || 'Make'} ${inline(detailsFor(stage).label)}`, 'sparkle', { value: stage, css: 'sb-primary', title: 'This path has none yet' });
    }
    if (canStart(stage) && count) {
      const { run } = source;
      if (run && !run.error) progress = `<span class="sb-stat" role="status"><i class="sb-spinner" aria-hidden="true"></i>Making ${run.card ? (target.gates ? 'an alternate' : 'a revision') : 'another take'}${run.agentName ? ` · ${esc(run.agentName)}` : ''}</span><span class="sb-stat sb-live-line" data-sb-live="${esc(run.job)}" data-short>${liveMarkup(run, true)}</span>${button('cancel-step', 'Cancel', 'close', { css: 'sb-quiet', value: stage })}`;
      else if (revision && !newPick && selected.length < 2 && !cannotStart(stage)) progress = `${run ? `<span class="sb-progress-reason" title="${esc(run.error)}">${esc(run.error)}</span>${button('retry-step', 'Retry', 'sparkle', { value: stage })}` : ''}${target.gates ? button('revise-step', 'Alternate', 'branch', { value: stage, title: 'Make a changed version next to this one' }) : button('revise-step', 'Revise', 'pen', { value: stage, title: 'Change this draft and keep your edits' })}${button('redo-step', 'Redo', 'sparkle', { value: stage, title: 'Make another take from the approved work. This one stays on the board.' })}${progress}`;
    }
    return `<footer class="sb-footer"><div class="sb-actions"><span class="sb-stat">${selected.length ? selected.length+' selected' : count+' '+noun+(count === 1 ? '' : 's')}</span>${tools.join('')}</div><div class="sb-actions sb-progress">${progress}</div></footer>`;
  }

  function earlierBlocker(stage, target = board()) {
    if (target.gates) return inputsFor(stage,target).find(item => item.boardId===target.id && stale(item.result))?.stage;
    const keys = stageKeys(target);
    return keys.slice(0, keys.includes(stage) ? keys.indexOf(stage) : keys.length).find(key => {
      const decision = activeApproval(target.frames[key]);
      return !decision || stale(decision);
    });
  }

  // The dotted line under a field. Dragging it makes that field taller or shorter.
  const fieldLine = (stage) => phaseLayout.get(stage).folded ? '' :
    `<span class="sb-field-line" data-field-line="${esc(stage)}" title="Drag to resize ${esc(detailsFor(stage).label)}"></span>`;

  function stageMarkup(stage) {
    const source = board().frames[stage];
    const details = detailsFor(stage);
    const accepted = activeApproval(source);
    const draftChanged = accepted && (source.pick !== accepted.cardId ||
      source.cards.find(card => card.id === source.pick)?.revisionId !== accepted.revisionId);
    const approvedLabel = accepted?.id === 'example-'+stage ? 'Demo approval' : 'Approved';
    const status = source.passed ? (stale(source.passed) || !gates.output(board(),stage) ? 'Needs review' : 'Used without approval') : accepted ? (stale(accepted) ? 'Needs review' : draftChanged ? 'Approval pinned · Draft changed' : approvedLabel) : source.cards.some(c=>c.kind!=='note') ? '' : cannotStart(stage);
    const layout = phaseLayout.get(stage);
    const folded = layout.folded;
    const ref = inheritedReference(stage);
    const reference = ref ? `<button type="button" class="sb-lock" data-sb-action="inherited" title="Open inherited reference: ${esc(ref.title)}">${preview(ref.revision, { label: ref.title })}<span class="sb-lock-label">${esc(ref.title)}</span>${icon('lock', 12)}</button>` : '';
    const title = accepted ? `<button type="button" class="sb-btn sb-quiet sb-fold-title" data-sb-action="fold" data-sb-value="${stage}" aria-expanded="${!folded}" title="${folded ? 'Expand' : 'Collapse'} ${esc(details.label)}">${icon(folded ? 'chevron' : 'down', 14)}${esc(details.label)}</button>` : `<span class="sb-phase-label">${esc(details.label)}</span>`;
    const inbox = [
      ['blender', 'Blender', blenderSends(stage).length],
      ['captures', 'Unreal', captures(stage).length],
      ['plans', 'Plans', plans(stage).filter(job => ['waiting', 'applying', 'failed', 'stopped', 'partial'].includes(planState(job))).length],
    ].map(([kind, label, count]) => count ? button(`overview-${kind}`, `${label} · ${count}`, '', { compact: true, value: stage, css: 'sb-overview-work' }) : '').join('');
    const order = [...phaseLayout.keys()];
    const above = order[order.indexOf(stage) - 1];
    const movable = board().gates?.length > 1 && !(above === undefined && gates.startsWithConcept(board()));
    const crease = `<div class="sb-divider">${above ? fieldLine(above) : ''}<div class="sb-phase-heading">${movable ? `<span class="sb-gate-grip" data-gate-grip="${esc(stage)}" title="Drag to move ${esc(details.label)}">${title}</span>` : title}${board().gates?.find(g=>g.id===stage)?.locked ? button('gate-lock','Unlock '+details.label,'lock',{value:stage,iconOnly:true,css:'sb-quiet'}) : ''}${board().gates ? button('gate-add','Add gate','plus',{css:'sb-quiet',iconOnly:true,value:stage,title:'Insert a gate below'}) : ''}${movable ? button('remove-gate','Remove '+details.label,'close',{css:'sb-quiet',iconOnly:true,value:stage}) : ''}${inbox}${status ? `<span class="sb-step-status${status === 'Needs review' ? ' is-stale' : ''}">${status}</span>` : ''}${folded ? `<span class="sb-fold-caption">${esc(accepted.snapshot.caption)}</span>` : ''}</div>${folded ? '' : footerMarkup(stage)}</div>`;
    return `<section class="sb-work${folded ? ' is-folded' : ''}" data-sb-section="${stage}" data-sheet-height="${layout.bottom - layout.top}" aria-label="${esc(details.label)}" style="top:${layout.top}px;--sb-content-top:${layout.y - layout.top}px">
      <div class="sb-phase-chrome">${crease}${folded ? '' : `<div class="sb-framehead"><div class="sb-actions">${reference}${blenderButton(stage)}${captureButton(stage)}${applyButton(stage)}${source.approvals?.length || canStart(stage) ? button('stage-settings', 'Stage settings', 'dots', { css: 'sb-quiet', iconOnly: true }) : ''}${details.action === 'review' && ref && isMesh(ref.revision) ? button('use-model','Use model','cube',{compact:true}) : ''}
      ${canStart(stage) ? '' : button('agent', 'Ask agent', 'sparkle', { compact: true, css: 'sb-quiet' })}${button('upload', details.add, 'upload', { compact: true })}</div></div>${emptyMarkup(stage)}`}</div>
      ${folded ? '' : `<div class="sb-phase-content">${lanes(source)}${shapesMarkup({...source, cards: shownCards(source)}, stage, {selectedLink: selectedLink?.stage === stage ? selectedLink.id : undefined})}${shownCards(source).map(card => cardMarkup(card, stage)).join('')}</div>`}</section>`;
  }

  // Canvas 1.22: drafts and cameras the Blender extension sent to this board wait here until someone adds them.
  let blenderJobs = [];
  let blenderKey = '', refreshNumber = 0, refreshDeferred = false;
  function refreshHeaders() {
    if (!refreshDeferred || dialog.open || gesture) return;
    refreshDeferred = false;
    render();
  }
  const blenderSends = (stage) => pendingSends(blenderJobs, board()).filter((send) => !stage || send.stage === stage);
  function blenderButton(stage) {
    const count = blenderSends(stage).length;
    return count ? button('blender-sends', `From Blender · ${count}`, 'upload', { compact: true, value: stage, title: 'Drafts and cameras sent from Blender. Nothing is added until you choose Add.' }) : '';
  }
  async function refreshBlenderSends() {
    if (demo || !data || document.visibilityState === 'hidden') return;
    const request = ++refreshNumber;
    try {
      const response = await fetch('/api/jobs', { cache: 'no-store' });
      if (!response.ok) return;
      const {jobs:all = [],tools} = await response.json();
      if (request !== refreshNumber) return;
      updateUsage(all);
      if (tools) { unrealLive = !!tools.unreal; blenderFound = !!tools.blender; }
      blenderJobs = all.filter((job) => job.kind === 'extension');
      captureJobs = all.filter((job) => job.kind === 'capture');
      applyJobs = all.filter((job) => job.kind === 'apply');
    } catch { return; }
    const key = [unrealLive,blenderFound].join('-')+JSON.stringify([...blenderJobs, ...captureJobs, ...applyJobs].map((job) => [job.id, job.dismissed, job.status, job.partialRestore, !!job.restored]));
    if (key !== blenderKey) {
      blenderKey = key;
      refreshDeferred = true;
      refreshHeaders();
    }
  }
  function openBlenderSends(stage) {
    const sends = blenderSends(stage);
    if (!sends.length) { closeDialog(); announce('Nothing from Blender is waiting'); return; }
    const owner = board();
    const rows = sends.map(({ job, draft, cameras }) => {
      const card = owner.frames[job.stage]?.cards.find((entry) => entry.id === job.route?.card);
      const where = `${card?.caption || job.route?.cardName || 'Card'}${job.route?.laneName ? ` · ${job.route.laneName}` : ''}`;
      const file = (job.source?.file || '').split(/[\\/]/).pop() || 'an unsaved file';
      return `<li class="sb-blender-send" data-job="${esc(job.id)}"><div><strong>${esc(sendSummary({ job, draft, cameras }))}</strong><p>For ${esc(where)} · from ${esc(file)} · ${esc(new Date(job.created).toLocaleString())}</p>${card ? '' : '<p>Its card is no longer on this phase. You choose where the draft goes.</p>'}</div><div class="sb-actions">${draft ? button('blender-add', 'Add draft', 'plus', { compact: true, value: job.id, css: 'sb-primary' }) : ''}${cameras.length ? button('blender-cameras', 'Add cameras', 'plus', { compact: true, value: job.id }) : ''}${button('blender-dismiss', 'Dismiss', 'close', { compact: true, value: job.id, css: 'sb-quiet' })}</div></li>`;
    }).join('');
    modal({ title: 'From Blender', description: 'Each draft is added as a new revision of its card. Approvals stay as they are and nothing is approved.',
      body: `<ul class="sb-blender-sends">${rows}</ul>`, id: 'blender-sends', css: 'sb-blender' });
  }
  async function addBlenderDraft(jobId) {
    const send = blenderSends().find((entry) => entry.job.id === jobId);
    if (!send?.draft) return;
    const { job } = send;
    const owner = board();
    const phase = owner.frames[job.stage];
    if (!phase) throw new Error('This phase is no longer on the board. The draft stays in Blender’s send list.');
    const card = phase.cards.find((entry) => entry.id === job.route?.card && entry.kind !== 'note');
    const input = blenderRevision(job);
    if (card) {
      // Sent for the version that was shown then; if the card moved on, the draft is added without switching to it.
      createCandidates([{ ...input, earlier: !!job.route?.revision && activeRevision(card)?.id !== job.route.revision }], { toBoard: owner, toStage: job.stage, revisionCardId: card.id });
    } else {
      closeDialog();
      createCandidates([input], { toBoard: owner, toStage: job.stage, lane: await resultLane(phase, job.route || {}) });
    }
    announce(`Draft from Blender added to ${card?.caption || 'the board'}`);
  }
  function addBlenderCameras(jobId) {
    const send = blenderSends().find((entry) => entry.job.id === jobId);
    if (!send?.cameras.length) return;
    const owner = board();
    let result;
    edit(() => {
      result = mergeCameras(owner.cameras, send.cameras, jobId, uid);
      owner.acceptedCameraSends = [...new Set([...(owner.acceptedCameraSends || []),
        ...owner.cameras?.map(camera => camera.fromBlender).filter(Boolean) || [], jobId])];
      owner.cameras = result.list;
    }, 'Cameras from Blender added');
    announce(`${result.added} camera${result.added === 1 ? '' : 's'} added, ${result.updated} updated`);
  }
  // Canvas 1.25: captures requested from Unreal wait here: for Unreal, then as images until someone adds them.
  let captureJobs = [];
  const captures = (stage) => captureEntries(captureJobs, board()).filter((entry) => !stage || entry.stage === stage);
  function captureButton(stage) {
    const list = captures(stage);
    const counts = ['ready', 'failed', 'waiting'].map(state => {
      const count = list.filter(entry => entry.state === state).length;
      return count ? `${count} ${state}` : '';
    }).filter(Boolean).join(' · ');
    const request = stage === 'game' ? button('capture-request', 'Capture in Unreal', 'camera', { compact: true, value: stage, title: 'Ask Unreal for a capture of a board camera' }) : '';
    return `${list.length ? button('captures', `Unreal · ${counts}`, 'camera', { compact: true, value: stage, title: 'Captures requested from Unreal. Nothing is added until you choose Add.' }) : ''}${request}`;
  }
  function openCaptures(stage) {
    const list = captures(stage);
    if (!list.length) { closeDialog(); announce('No Unreal captures are waiting'); return; }
    const owner = board();
    const rows = list.map(({ job, state }) => {
      const card = owner.frames[job.stage]?.cards.find((entry) => entry.id === job.route?.card);
      const where = card?.caption || job.route?.cardName || 'a new card';
      const camera = job.capture?.camera?.name || 'Camera';
      const report = job.source?.report;
      const detail = state === 'ready' ? `${findingSummary(report)} · ${report?.level ? report.level.split('/').pop() : 'level unknown'}`
        : state === 'failed' ? (job.message || 'Unreal could not capture this view.')
        : job.status === 'working' ? 'Capturing in Unreal…' : 'Waiting for Unreal: in the editor choose Hoard, Run captures.';
      const findings = state === 'ready' ? `<ul class="sb-capture-findings">${(report?.findings || []).filter((f) => f.status !== 'ok').map((f) => `<li data-status="${esc(f.status)}">${esc(f.text)}</li>`).join('')}</ul>` : '';
      const image = state === 'ready' ? `<img class="sb-capture-image" src="${esc(job.results[0].url)}" alt="${esc(camera)} captured in Unreal">` : '';
      const actions = state === 'ready'
        ? `${button('capture-add', 'Add draft', 'plus', { compact: true, value: job.id, css: 'sb-primary' })}${button('capture-dismiss', 'Dismiss', 'close', { compact: true, value: job.id, css: 'sb-quiet' })}`
        : state === 'failed' ? button('capture-dismiss', 'Dismiss', 'close', { compact: true, value: job.id, css: 'sb-quiet' })
        : button('capture-cancel', 'Cancel', 'close', { compact: true, value: job.id, css: 'sb-quiet' });
      return `<li class="sb-blender-send sb-capture" data-job="${esc(job.id)}">${image}<div><strong>${esc(camera)} for ${esc(where)}</strong><p>${esc(detail)}</p>${findings}${state === 'ready' && !card && job.route?.card ? '<p>Its card is no longer on this phase. You choose where the draft goes.</p>' : ''}</div><div class="sb-actions">${actions}</div></li>`;
    }).join('');
    modal({ title: 'Unreal captures', description: 'Each capture is added as a new draft revision. Read the findings and tick the phase checks yourself; nothing is approved.',
      body: `<ul class="sb-blender-sends">${rows}</ul>`, id: 'captures', css: 'sb-blender' });
  }
  async function addCapture(jobId) {
    const entry = captures().find((item) => item.job.id === jobId && item.state === 'ready');
    if (!entry) return;
    const { job } = entry;
    const owner = board();
    const phase = owner.frames[job.stage];
    if (!phase) throw new Error('This phase is no longer on the board. The capture stays in the list.');
    const card = phase.cards.find((item) => item.id === job.route?.card && item.kind !== 'note');
    const input = captureRevision(job);
    if (card) createCandidates([{ ...input, earlier: !!job.route?.revision && activeRevision(card)?.id !== job.route.revision }], { toBoard: owner, toStage: job.stage, revisionCardId: card.id });
    else {
      closeDialog();
      createCandidates([input], { toBoard: owner, toStage: job.stage, lane: await resultLane(phase, job.route || {}) });
    }
    announce(`Unreal capture added to ${card?.caption || 'the board'}`);
  }
  async function captureJobAction(jobId, op) {
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/${op}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Hoard could not update this capture.');
    const job = await response.json();
    captureJobs = captureJobs.map((entry) => entry.id === jobId ? job : entry);
  }
  async function requestCapture({ stage, card = '', cameras, resolution, source = null }) {
    const response = await fetch('/api/unreal-data/capture', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ board: board().id, stage, ...(card && { card }), ...(source && { source }), cameras, resolution }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Hoard could not request the capture.');
    captureJobs = [...captureJobs, ...result.jobs];
    render();
    return result;
  }
  function openCaptureRequest(stage) {
    const owner = board();
    const cameras = (owner.cameras || []).filter((camera) => camera?.id);
    if (!cameras.length) { announce('Save a board camera in 3D Focus first: Camera, Save view as camera.'); return; }
    const cards = (owner.frames[stage]?.cards || []).filter((card) => card.kind !== 'note');
    const picked = cards.find((card) => selection.has(card.id));
    modal({ title: 'Capture in Unreal', description: 'Unreal renders each chosen board camera when you choose Hoard, Run captures in the editor. The images come back here as drafts.',
      body: `<fieldset class="sb-capture-cameras"><legend>Board cameras</legend>${cameras.map((camera, index) => `<label class="sb-check"><input type="checkbox" name="camera" value="${esc(camera.id)}"${index === 0 ? ' checked' : ''}> ${esc(camera.name || 'Camera')}</label>`).join('')}</fieldset>
        <label>Size<select name="resolution">${CAPTURE_SIZES.map(([w, h]) => `<option value="${w}x${h}"${w === 1920 && h === 1080 ? ' selected' : ''}>${w} × ${h}</option>`).join('')}</select><span class="sb-fieldhint">The width; the height follows each camera's aspect.</span></label>
        <label>Card<select name="card"><option value="">A new card</option>${cards.map((card) => `<option value="${esc(card.id)}"${card === picked ? ' selected' : ''}>${esc(card.caption || 'Untitled')}</option>`).join('')}</select></label>`,
      footer: submitButton('Request capture'), id: 'capture-request',
      async onSubmit(form) {
        const ids = form.getAll('camera');
        if (!ids.length) throw new Error('Choose at least one board camera.');
        const [w, h] = String(form.get('resolution')).split('x').map(Number);
        const result = await requestCapture({ stage, card: String(form.get('card') || ''), cameras: ids, resolution: [w, h] });
        closeDialog();
        announce(result.paired ? result.message : `${result.message} Pair the Unreal editor script in Connections first.`);
      } });
  }
  // Canvas 1.26: plans of saved 3D reviews staged for Blender or Unreal, and what the tools report back.
  let applyJobs = [];
  let applyStage = '';
  let applyTool = 'blender';
  const plans = (stage) => planEntries(applyJobs, board(), stage);
  function applyButton(stage) {
    const list = plans(stage);
    if (!list.length && !reviewSteps(board(), [stage]).length) return '';
    const waiting = list.filter((job) => ['waiting', 'applying'].includes(planState(job))).length;
    return button('apply', waiting ? `Stage changes · ${waiting} waiting` : 'Stage changes', 'check', { compact: true, value: stage, css: waiting ? '' : 'sb-quiet',
      title: 'Stage saved 3D reviews to apply in Blender or Unreal, and see what was applied' });
  }
  function openApply(stage) {
    applyStage = stage;
    const owner = board();
    const history = plans(stage).map((job) => {
      const state = planState(job);
      const skipped = skippedLines(job);
      const actions = state === 'waiting' ? button('apply-cancel', 'Cancel', 'close', { compact: true, value: job.id, css: 'sb-quiet' })
        : state === 'applying' ? '' : button('apply-dismiss', 'Dismiss', 'close', { compact: true, value: job.id, css: 'sb-quiet' });
      return `<li class="sb-blender-send sb-plan" data-job="${esc(job.id)}" data-state="${esc(state)}"><div><strong>${esc(TOOLS[job.plan.tool])} · ${esc(stepsText(job))}</strong><p>${esc(planLine(job))}</p>${job.plan.target ? `<p>${esc(job.plan.target.project)} · ${esc(job.plan.target.level)}</p>` : ''}<p>Staged ${esc(new Date(job.created).toLocaleString())}</p>${skipped.length ? `<ul class="sb-capture-findings">${skipped.map((line) => `<li data-status="check">${esc(line)}</li>`).join('')}</ul>` : ''}</div><div class="sb-actions">${actions}</div></li>`;
    }).join('');
    const steps = reviewSteps(owner, stageKeys(owner));
    const choices = steps.map((step) => `<label class="sb-check"><input type="checkbox" name="step" value="${esc(`${step.stage}|${step.card}|${step.revision}`)}"${step.stage === stage && step.current ? ' checked' : ''}> ${esc(detailsFor(step.stage)?.label || step.stage)} · ${esc(step.cardName)} v${step.version} · ${step.count} change${step.count === 1 ? '' : 's'}${step.approved ? ' · approved' : ''}</label>`).join('');
    const destinations = new Map();
    modal({ title: 'Apply in Blender or Unreal', id: 'apply', css: 'sb-blender',
      description: 'A plan applies saved 3D reviews in order, only when someone presses Apply in the tool after a dry run. Blender runs the plan as one undoable operation. Unreal creates an undo entry per step. Restore covers the plan. Hoard never saves the file or level, and nothing is approved.',
      body: `${history ? `<ul class="sb-blender-sends">${history}</ul>` : ''}${steps.length ? `<fieldset class="sb-capture-cameras"><legend>Stage a plan: reviews, applied in this order</legend>${choices}</fieldset>
        <label>Apply in<select name="tool">${Object.entries(TOOLS).map(([id, label]) => `<option value="${id}"${id === applyTool ? ' selected' : ''}>${label}</option>`).join('')}</select><span class="sb-fieldhint">Objects are matched by name in Blender and by actor label in Unreal.</span></label>
        <div data-plan-destination></div>` : '<p>No saved 3D review on this board proposes changes. Save one in 3D Focus first.</p>'}`,
      footer: steps.length ? submitButton('Stage plan') : '',
      async onSubmit(form) {
        applyTool = String(form.get('tool'));
        const chosen = checkSteps(form.getAll('step').map((value) => { const [stage, card, revision] = String(value).split('|'); return { stage, card, revision }; }));
        const destination = applyTool === 'unreal' ? destinations.get(form.get('level')) : {};
        if (!destination) throw new Error('Choose a project and level sent from Unreal.');
        const response = await fetch('/api/apply-data/plan', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ board: owner.id, stage, tool: applyTool, steps: chosen, ...destination }) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Hoard could not stage the plan.');
        applyJobs = [result.job, ...applyJobs];
        render();
        openApply(stage);
        announce(result.paired ? result.message : `${result.message} Pair ${TOOLS[result.job.plan.tool]} in Connections first.`);
      } });
    const tool = dialog.querySelector('select[name="tool"]');
    if (!tool) return;
    const field = dialog.querySelector('[data-plan-destination]');
    const showDestination = async () => {
      field.replaceChildren();
      if (tool.value !== 'unreal') return;
      field.innerHTML = '<label>Target project and level<select name="level" required><option value="">Loading levels…</option></select></label>';
      const select = field.querySelector('select');
      try {
        const response = await fetch('/api/unreal-data/cameras', { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const { levels } = await response.json();
        if (!select.isConnected) return;
        destinations.clear();
        for (const { project, level } of levels) {
          if (project && level) destinations.set(level, { project, level });
        }
        select.innerHTML = '<option value="">Choose a level…</option>' + [...destinations.values()]
          .map(({ project, level }) => `<option value="${esc(level)}">${esc(project)} · ${esc(level)}</option>`).join('');
        if (!destinations.size) {
          select.options[0].textContent = 'No levels received';
          field.insertAdjacentHTML('beforeend', '<p>In Unreal, choose Hoard › Send level to Hoard, then reopen Stage changes.</p>');
        }
      } catch {
        select.innerHTML = '<option value="">Could not load levels. Reopen Stage changes to retry.</option>';
      }
    };
    tool.addEventListener('change', showDestination);
    void showDestination();
  }
  async function applyJobAction(jobId, op) {
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/${op}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Hoard could not update this plan.');
    const job = await response.json();
    applyJobs = applyJobs.map((entry) => entry.id === jobId ? job : entry);
  }
  async function dismissBlenderSend(jobId) {
    const response = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/dismiss`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!response.ok) throw new Error('Hoard could not dismiss this send.');
    blenderJobs = blenderJobs.map((job) => job.id === jobId ? { ...job, dismissed: true } : job);
  }

  function canvasMarkup(stages) {
    return `<div class="sb-viewport${connecting ? ' is-connecting' : ''}${hand ? ' is-hand' : ''}${listMode ? ' is-list' : ''}" data-board="${esc(board().id)}" tabindex="0" aria-label="Storyboard canvas">
      <div class="sb-world">${stages.map(stageMarkup).join('')}<div class="sb-phase-chrome sb-field-end" style="top:${phaseLayout.get(stages.at(-1)).bottom}px">${fieldLine(stages.at(-1))}</div>${boardLinks()}</div>
      ${listMode ? `<div class="sb-list-pane">${listMarkup(activeStage())}${footerMarkup(activeStage())}</div>` : ''}${zoomMarkup()}</div>`;
  }

  function boardLinks(changedCards) {
    const stages = new Map();
    for (const [stage, layout] of phaseLayout) {
      if (layout.folded) continue;
      const source = board().frames[stage];
      const cards = visibleCards({...source, cards: stage === activeStage() && changedCards ? changedCards : source.cards});
      stages.set(stage, { y: layout.y, cards, groups:source.groups });
    }
    return phaseLinksMarkup(board().links, stages, selectedLink?.stage === null ? selectedLink.id : undefined, board().gates && stringsMarkup(board(), stages));
  }

  function overviewMarkup() {
    const target = board();
    const cards = historyMarkup({board:target, stages:stageKeys(target),
      labels:labelsFor(target),
      locked, stale, preview, esc});
    const children = data.boards.filter((item) => item.parent?.boardId === target.id);
    return `<section class="sb-overview"><div class="sb-overview-header"><div><h1>${esc(target.title)}</h1><p>${esc(RECIPES[target.recipe]?.label || 'Storyboard')}</p></div><div class="sb-inline">${button('fork','Duplicate branch','branch')}${button('stage', 'Open current stage', 'arrow', { css: 'sb-primary', value: target.stage })}</div></div>${cards}<div class="sb-brief"><div class="sb-inline"><strong>Board brief</strong>${button('brief', 'Edit brief', '', { css: 'sb-quiet' })}</div><p>${esc(target.brief || 'Add references, requirements and constraints for this board.')}</p></div>${children.length ? `<div class="sb-related"><strong>Child storyboards</strong><div class="sb-inline">${children.map((child) => button('open-board', child.title, 'arrow', { value: child.id })).join('')}</div></div>` : ''}${target.parent ? `<div class="sb-related"><strong>Parent storyboard</strong><div class="sb-inline">${button('open-board', data.boards.find((b) => b.id === target.parent.boardId)?.title || 'Open parent', 'arrow', { value: target.parent.boardId })}</div></div>` : ''}</section>`;
  }

  function focusPhase(stage) {
    if (!stage || stage === activeStage()) return;
    selectedByStage.set(activeStage(), selection);
    board().stage = stage;
    selection = selectedByStage.get(stage) || new Set();
    pointer = null;
    markActive();
    enqueueSave(250);
  }

  function focusSection(node) {
    if (!node || node.classList.contains('is-folded') || !viewport() || gesture || (dialog.open && dialogID !== 'library')) return;
    focusPhase(node.dataset.sbSection);
  }

  function markActive() {
    for (const node of host.querySelectorAll('[data-sb-section]')) {
      node.classList.toggle('is-active', node.dataset.sbSection === activeStage());
    }
  }

  function stageAt(clientY) {
    const rect = viewport()?.getBoundingClientRect();
    if (!rect || !view) return activeStage();
    const y = (clientY - rect.top - view.y) / view.z;
    const phases = [...phaseLayout.entries()];
    const phase = phases.find(([, item]) => y < item.bottom) || phases.at(-1);
    if (!phase?.[1].folded) return phase?.[0];
    const index = phases.indexOf(phase);
    return phases.slice(index + 1).find(([, item]) => !item.folded)?.[0] ||
      phases.slice(0, index).reverse().find(([, item]) => !item.folded)?.[0];
  }

  function trackCamera() {
    const rect = viewport()?.getBoundingClientRect();
    if (!rect || gesture || (dialog.open && dialogID !== 'library')) return;
    focusPhase(stageAt(rect.top + rect.height * .34));
    pointer = null;
  }

  function layoutPhases(stages) {
    let top = 0;
    return new Map(stages.map(stage => {
      const source = board().frames[stage];
      const folded = !!(source.collapsed && activeApproval(source));
      const minY = Math.min(0, ...source.cards.map(card => card.y - headroom(source)));
      const y = top + 154 - minY;
      const maxY = Math.max(0, ...source.cards.map(card => card.y + (card.h || 145) + (card.kind === 'note' ? 0 : 55)));
      // A person can make a field taller. It never gets shorter than its cards, or than the empty state's buttons.
      const least = source.cards.length ? y + maxY + 32 - top : EMPTY_FIELD;
      const height = source.height ? Math.max(least, source.height) : source.cards.length ? least : 430;
      const bottom = top + (folded ? 72 : height);
      const layout = { top, y, bottom, folded, least };
      top = bottom;
      return [stage, layout];
    }));
  }

  function render(reveal) {
    finishFold(host);
    cancelArrow();
    if (mapActive) { stopPlaying(); renderMap(); return; }
    if (!data) return;
    const old = viewport();
    const same = old?.dataset.board === board().id;
    const previous = old?.querySelector('.sb-work.is-active')?.dataset.sbSection;
    const prevLayout = phaseLayout;
    const animateFold = foldAnimation && same && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const foldingContent = animateFold && new Map([...old.querySelectorAll('.sb-phase-content')].map(node => [node.parentElement.dataset.sbSection, node]));
    if (cameraBoard !== board().id) focusBoard();
    if (frame().collapsed) frame().collapsed = false;
    const stages = stageKeys(board()).filter(stage => !locked(stage));
    phaseLayout = layoutPhases(stages);
    host.innerHTML = menuBar() + (overview ? overviewMarkup() : canvasMarkup(stages));
    updateSave();
    placePlaying();
    if (overview) return;
    autoplay();
    markActive();
    let usedLegacy = false;
    if (!view && legacyView && phaseLayout.has(activeStage())) {
      view = { ...legacyView, y: legacyView.y - phaseLayout.get(activeStage()).y * legacyView.z };
      legacyView = null;
      usedLegacy = true;
    }
    if (!view) view = fittedView(activeStage(), viewport()) || {...DEFAULT_VIEW};
    if (same && previous === activeStage() && !reveal) {
      const shift = (prevLayout.get(previous)?.y || 0) - (phaseLayout.get(previous)?.y || 0);
      if (shift) {
        view = {...view, y: view.y + shift * view.z};
        rememberView();
      }
    }
    applyView();
    if (!usedLegacy && (reveal ?? (same && previous && previous !== activeStage()))) revealStage(activeStage());
    if (animateFold) {
      const area = viewport();
      for (const [stage, item] of phaseLayout) {
        const before = prevLayout.get(stage);
        if (before && before.top !== item.top) section(stage)?.animate?.([
          {translate: `0 ${before.top - item.top}px`}, {translate: '0 0'},
        ], {duration: 210, easing: 'ease-out'});
        if (before?.folded && !item.folded) section(stage)?.querySelector('.sb-phase-content')?.animate?.([
          {opacity: .15, transform:'rotateX(85deg)'}, {opacity: 1, transform:'rotateX(0deg)'},
        ], {duration: 180, easing: 'ease-out'});
        const content = foldingContent.get(stage);
        if (item.folded && content?.animate) {
          content.style.top = `${before.y - before.top}px`;
          content.inert = true;
          content.setAttribute('aria-hidden', 'true');
          section(stage).append(content);
          const animation = content.animate([{opacity:1, transform:'rotateX(0deg)'}, {opacity:0, transform:'rotateX(-85deg)'}],
            {duration: 140, easing: 'ease-out', fill: 'forwards'});
          animation.onfinish = () => content.remove();
        }
      }
      area.querySelector('.sb-board-links')?.animate?.([{opacity: 0}, {opacity: 1}], {duration: 220});
    }
    foldAnimation = false;
  }

  function applyView() {
    const area = viewport();
    const layer = area?.querySelector('.sb-world');
    if (!area || !layer || !view) return;
    view = {...view, y: Math.min(0, view.y)};
    const {x, y, z} = view;
    area.style.setProperty('--sb-inverse', String(clamp(1/z, .5, 5)));
    area.style.setProperty('--sb-chrome-scale', String(1/z));
    area.style.setProperty('--sb-chrome-left', `${-x/z}px`);
    area.style.setProperty('--sb-screen-width', `${area.clientWidth}px`);
    area.classList.toggle('is-distant', z < .62);
    area.classList.toggle('is-miniature', z < .25);
    area.style.setProperty('--sb-mini-scale', String(Math.min(1, z * 4)));
    area.classList.toggle('is-midzoom', z < .86);
    layer.dataset.camera = [x,y,z].join(',');
    layer.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    const dots = Math.max(10, 22 * z);
    area.style.setProperty('--sb-dots', `${dots}px`);
    area.style.setProperty('--sb-dot-x', `${x % dots}px`);
    area.style.setProperty('--sb-dot-y', `${y % dots}px`);
    area.querySelector('.sb-zoom').textContent = `${Math.round(z * 100)}%`;
  }

  function fittedView(stage, area) {
    const layout = phaseLayout.get(stage);
    if (!layout || !area?.clientWidth || !area?.clientHeight) return;
    const cards = board().frames[stage].cards;
    if (!cards.length) return { x: 45, y: 22 - layout.top, z: 1 };
    const inset = board().frames[stage].groups?.length || board().frames[stage].branches?.length ? 26 : 0;
    const left = Math.min(...cards.map(card => card.x)) - inset;
    const right = Math.max(...cards.map(card => card.x + card.w)) + inset;
    const bottom = Math.max(...cards.map(card => layout.y + card.y + (card.h || 145) + (card.kind === 'note' ? 0 : 55)));
    const pad = Math.min(42, area.clientWidth * .06);
    const z = clamp(Math.min((area.clientWidth - pad * 2) / Math.max(1, right - left),
      (area.clientHeight - 64) / Math.max(1, bottom - layout.top), 1.12), .12, 2.8);
    return { x: (area.clientWidth - (right - left) * z) / 2 - left * z,
      y: 22 - layout.top * z, z };
  }

  function fitAll() {
    const area = viewport();
    const cards = [...phaseLayout].flatMap(([stage, layout]) => layout.folded ? [] : board().frames[stage].cards);
    const left = cards.length ? Math.min(...cards.map(card => card.x)) - 24 : 0;
    const right = cards.length ? Math.max(...cards.map(card => card.x + card.w)) + 24 : 800;
    const height = [...phaseLayout.values()].at(-1).bottom;
    const z = clamp(Math.min((area.clientWidth - 32)/(right-left), (area.clientHeight - 60)/height), .01, 1);
    stopCamera();
    view = {x:(area.clientWidth - (left + right) * z)/2, y:0, z};
    applyView();
    rememberView();
  }

  function fitView(remember = true) {
    const fitted = fittedView(activeStage(), viewport());
    if (!fitted) return;
    stopCamera();
    view = fitted;
    applyView();
    if (remember) rememberView();
  }

  function rememberView() {
    viewportMoved = true;
    clearTimeout(saveViewTimer);
    saveViewTimer = setTimeout(saveViewport, 160);
  }

  function stopCamera() {
    cameraAnimation++;
    wheelTarget = null;
    zoomTarget = null;
  }

  function revealStage(stage) {
    const phase = phaseLayout.get(stage);
    if (!view || !phase) return;
    if (view.z < .25) {
      const fitted = fittedView(stage, viewport());
      if (fitted) view = {...fitted, y:view.y};
    }
    const destination = Math.min(0, 22 - phase.top * view.z);
    const start = view.y;
    const area = viewport();
    stopCamera();
    const animation = cameraAnimation;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || Math.abs(destination - start) < 3) {
      view = {...view, y: destination};
      applyView();
      rememberView();
      return;
    }
    const started = performance.now();
    function step(time) {
      // A redraw of this board, as when a run starts, must not stop the move.
      if (animation !== cameraAnimation || area?.dataset.board !== viewport()?.dataset.board) return;
      const progress = clamp((time - started) / 240, 0, 1);
      view = {...view, y: start + (destination - start) * (1 - (1 - progress) ** 3)};
      applyView();
      rememberView();
      if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function zoomAt(factor, clientX, clientY, animate = false) {
    const rect = viewport()?.getBoundingClientRect();
    if (!rect || !view) return;
    const x = clientX === undefined ? rect.width / 2 : clientX - rect.left;
    const y = clientY === undefined ? rect.height / 2 : clientY - rect.top;
    // Repeated button or key presses build on the zoom still animating, not on the frame shown.
    const from = zoomTarget && zoomTarget.x === x && zoomTarget.y === y ? zoomTarget.z : view.z;
    const zoom = clamp(from * factor, Math.min(view.z, .12), 5);
    stopCamera();
    const start = view;
    const at = (z) => ({ x: x - (x - start.x) * (z / start.z), y: y - (y - start.y) * (z / start.z), z });
    if (!animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || Math.abs(zoom / start.z - 1) < .01) {
      view = at(zoom);
      applyView();
      rememberView();
      return;
    }
    zoomTarget = { x, y, z: zoom };
    const animation = cameraAnimation;
    const area = viewport();
    const started = performance.now();
    function step(time) {
      if (animation !== cameraAnimation || area !== viewport()) return;
      const progress = 1 - (1 - clamp((time - started) / 140, 0, 1)) ** 3;
      view = at(start.z * (zoom / start.z) ** progress);
      applyView();
      rememberView();
      if (progress < 1) requestAnimationFrame(step);
      else zoomTarget = null;
    }
    requestAnimationFrame(step);
  }

  function scrollCamera(dx, dy, smooth) {
    const area = viewport();
    if (!smooth || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      stopCamera();
      view = {...view, x: view.x - dx, y: view.y - dy};
      applyView();
      trackCamera();
      rememberView();
      return;
    }
    const target = wheelTarget || view;
    wheelTarget = {...view, x: target.x - dx, y: Math.min(0, target.y - dy)};
    const animation = ++cameraAnimation;
    const start = view;
    const started = performance.now();
    function step(time) {
      if (animation !== cameraAnimation || area !== viewport()) return;
      const progress = 1 - (1 - clamp((time - started) / 135, 0, 1)) ** 3;
      view = {...start, x: start.x + (wheelTarget.x - start.x) * progress,
        y: start.y + (wheelTarget.y - start.y) * progress};
      applyView();
      trackCamera();
      rememberView();
      if (progress < 1) requestAnimationFrame(step);
      else wheelTarget = null;
    }
    requestAnimationFrame(step);
  }

  function worldPoint(clientX, clientY, stage = activeStage()) {
    const rect = viewport()?.getBoundingClientRect();
    const active = view || DEFAULT_VIEW;
    if (!rect) return { x: 0, y: 0 };
    return { x: Math.round((clientX - rect.left - active.x) / active.z),
      y: Math.round((clientY - rect.top - active.y) / active.z - (phaseLayout.get(stage)?.y || 0)) };
  }

  function showAddedCard(card) {
    const area = viewport();
    const layout = phaseLayout.get(activeStage());
    if (!area || !view || !layout || listMode) return;
    const {x, y, z} = view;
    const width = area.clientWidth, height = area.clientHeight;
    const left = card.x * z + x, top = (card.y + layout.y) * z + y;
    const right = left + card.w * z, bottom = top + (card.h + (card.kind === 'note' ? 0 : 55)) * z;
    const dx = Math.max(26 - left, Math.min(0, width - 26 - right));
    const dy = Math.max(26 - top, Math.min(0, height - 50 - bottom));
    if (!dx && !dy) return;
    stopCamera();
    view = {...view, x: x + dx, y: y + dy};
    applyView();
    rememberView();
  }

  function placement(target = frame(), index = 0) {
    const right = target.cards.reduce((max, card) => Math.max(max, card.x + card.w + 23), 0);
    return { x: right + index * 300, y: 22 };
  }

  let catalog = new Map();
  let archived = new Set();

  let previewTimer;
  async function refreshPreviews() {
    clearTimeout(previewTimer);
    try {
      const response = await fetch('/api/previews');
      if (!response.ok) return;
      const next = await response.json();
      const changed = JSON.stringify([next.sources, next.previews]) !== JSON.stringify([generated.sources, generated.previews]);
      generated = next;
      if (changed && data && !mapActive && !gesture && !otherDialog() && !isFolding(host)) render();
      if (root.isConnected && Object.values(next.previews || {}).some((p) => p.status === 'queued' || p.status === 'working')) {
        previewTimer = setTimeout(refreshPreviews, 4000);
      }
    } catch { /* Cards keep their placeholder until previews can be read. */ }
  }

  async function refreshAssets() {
    void refreshPreviews();
    try {
      const [assetResponse, metadataResponse] = await Promise.all([fetch('/api/catalogue'), fetch('/api/workspace/library')]);
      if (assetResponse.ok) catalog = new Map((await assetResponse.json()).items.map((item) => [item.uid, item]));
      if (metadataResponse.ok) archived = new Set((await metadataResponse.json()).data?.archived || []);
      if (data && !mapActive && !gesture && !otherDialog() && !isFolding(host)) render();
    } catch { /* Board drafts remain available if the catalogue cannot refresh. */ }
  }

  // A new revision a person makes from an existing one (a 3D review, image markup): the file and its context carry
  // over, the credit and origin of the earlier revision do not (20-D).
  function personRevision(source) {
    const next = { ...duplicate(source), id: uid(), parent: source.id, created: stamp() };
    for (const key of ['jobId', 'earlier', 'branchedFrom', 'copiedFrom', 'restoredRevision', 'restoredFrom', 'lineage']) delete next[key];
    return next;
  }

  function liveRevision(revision) {
    if (!revision?.asset || revision.retained || revision.unverified) return revision;
    const linked = catalog.get(revision.asset.uid) || revision.asset;
    return { ...revision, asset: { ...linked, archived: archived.has(revision.asset.uid) || !!linked.archived } };
  }

  function assetChanged(revision) {
    const from = revision?.asset;
    if (!from) return false;
    const live = catalog.get(from.uid);
    if (!live) return false;
    const expected = from.digest || from.sha256 || from.version;
    const found = live.digest || live.sha256 || live.version;
    return !!(expected && found && expected !== found);
  }

  function draftRevision(input, defaults = {}) {
    return { id: uid(), title: input.title || stripExtension(input.name) || defaults.title || 'Untitled draft',
      kind: input.kind || defaults.kind || 'Manual draft', created: stamp(),
      ...(input.modelStats && {modelStats:input.modelStats}), ...(input.review && {review:input.review}),
      ...(input.lighting && { lighting: duplicate(input.lighting) }),
      ...(input.url && { url: input.url }), ...(input.preview && { preview: input.preview }),
      ...(input.previews && { previews: input.previews }), ...(input.sha256 && { sha256: input.sha256 }),
      ...(input.asset && { asset: input.asset }), ...(input.notes && { notes: input.notes }),
      ...(input.jobId && { jobId: input.jobId }), ...(input.blender && { blender: input.blender }), ...(input.unreal && { unreal: input.unreal }), ...(input.earlier && { earlier: true }),
      ...(Number.isFinite(input.time) && { time: input.time }),
      ...(input.sourceRevision && { sourceRevision: input.sourceRevision }),
      ...(input.dependencies && { dependencies: input.dependencies }) };
  }

  function makeCard(revision, point, dimensions = {}) {
    return { id: uid(), kind: revision.asset ? 'asset' : 'draft', caption: revision.title, ...point,
      w: dimensions.w || 280, h: dimensions.h || 158, revisionId: revision.id, revisions: [revision] };
  }

  function createCandidates(inputs, { point, toBoard = board(), toStage = toBoard.stage, revisionCardId, alternativeOf, priorRevisionId, lane } = {}) {
    if (!inputs.length) return;
    const dest = toBoard.frames[toStage];
    if (!dest) return;
    const here = toBoard.id === board().id && toStage === activeStage();
    const parentCard = dest.cards.find((card) => card.id === revisionCardId);
    let lastCard;
    edit(() => {
      inputs.forEach((input, i) => {
        const revision = draftRevision(input, { kind: toStage === 'concept' ? 'Concept reference' : toStage === 'whitebox' ? 'Blockout draft' : 'Manual draft' });
        if (parentCard && i === 0) {
          revision.parent = priorRevisionId || parentCard.revisionId;
          parentCard.revisions.push(revision);
          if (!input.earlier) parentCard.revisionId = revision.id;
          lastCard = parentCard;
        } else {
          const inLane = lane && !point ? lanePlacement(dest, lane) : null;
          const place = point ? { x: point.x + i * 300, y: point.y } : inLane ? { x: inLane.x + i * 300, y: inLane.y } : placement(dest);
          lastCard = makeCard(revision, place);
          // A draft returned to an alternative joins that lane; Main and an unknown lane leave it in Main.
          if (lane && lane !== MAIN && branchById(dest, lane)) lastCard.branch = lane;
          if (alternativeOf) lastCard.alternativeOf = alternativeOf;
          // A file has no inputs of its own, so it joins the path that is lit now.
          if (toBoard.gates && !input.dependencies) lastCard.madeFrom = inputsFor(toStage, toBoard).filter(item => item.boardId === toBoard.id)
            .map(({pin}) => ({stage: pin.stage, cardId: pin.cardId}));
          dest.cards.push(lastCard);
        }
      });
      if (here && lastCard && !inputs.at(-1)?.earlier) {
        selection = new Set([lastCard.id]);
      }
    }, parentCard ? 'Draft revision added' : inputs.length === 1 ? 'Card added to board' : `${inputs.length} cards added to board`);
    if (here && !point && !inputs.at(-1)?.earlier) showAddedCard(lastCard);
  }

  function addItem(item, point) {
    if (!data || !item?.uid) return;
    if (mapActive) showBoard(board().id);
    if (overview) { overview = false; render(); }
    const source = catalog.get(item.uid) || item;
    const { uid: id, id: locator, name, tab, thumb, offline, digest, sha256, version, path, source: sourceName, file } = source;
    createCandidates([{ name, title: item.label || name, notes: item.note, time: item.time, kind: 'Library asset',
      asset: { uid: id, id: locator, name, tab, thumb, offline, digest, sha256, version, path, source: sourceName, file } }], { point });
  }

  // Removing a card that holds the pick or the active approval is refused until that is resolved; a card that earlier
  // approvals, later phases, child storyboards or alternatives depend on asks first (1.19.6, 19-B).
  function removeCards(confirmed = false) {
    if (!selection.size) return;
    const ids = new Set(selection);
    const count = currentCards().filter((card) => ids.has(card.id)).length;
    if (!count) return;
    const impact = mergeImpact(impactContext(), currentCards().filter((card) => ids.has(card.id)));
    const blocked = removalBlockers(impact);
    if (blocked.length) {
      modal({ title: 'Keep this card for now', id: 'remove-blocked', body: `<div class="sb-warning" data-sb-blockers>${blocked.map((reason) => `<p>${esc(reason)}</p>`).join('')}</div>` });
      return;
    }
    const held = confirmed ? [] : impact.filter(removalAffectsOthers);
    if (held.length) {
      modal({ title: `Remove ${count === 1 ? held[0].caption : `${count} cards`}?`, id: 'remove-confirm',
        description: 'Other work depends on what you are removing.',
        body: `<ul class="sb-impact" data-sb-impact>${held.map((entry) => `<li><b>${esc(entry.caption)}</b> ${esc(impactWords(entry).join(', '))}.</li>`).join('')}</ul><p>${impact.some(entry => entry.approved) ? 'Removing the approved card clears this phase’s approval. ' : ''}Decision history and later drafts stay available. Affected approvals will need review. Undo restores the cards and their approvals.</p>`,
        footer: submitButton('Remove anyway'),
        onSubmit() { closeDialog(); selection = ids; removeCards(true); } });
      return;
    }
    edit(() => {
      frame().cards = currentCards().filter((card) => !ids.has(card.id));
      if (ids.has(frame().pick)) frame().pick = null;
      if (ids.has(frame().passed?.cardId)) delete frame().passed;
      if (ids.has(activeApproval(frame())?.cardId)) frame().approvalId = null;
      pruneShapes(frame());
      prunePhaseLinks(board(), activeStage(), ids);
      pruneBranches(frame());
      resetTools();
      selection.clear();
    }, `${count === 1 ? 'Card' : `${count} cards`} removed from board`);
  }

  function selectCard(id, multi = false, focus = false) {
    selectedLink = null;
    const card = named(id);
    if (!card) return;
    if (multi) {
      if (selection.has(id)) selection.delete(id);
      else selection.add(id);
      render();
    } else {
      selection = new Set([id]);
      lightPath(card);
      render();
    }
    if (focus) section()?.querySelector(`[data-sb-card="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }

  // Moving to another path is a way of looking at the board, like opening a gate: saved, but not an undo step.
  function lightPath(card) {
    if (!board().gates || board().flow || card.kind === 'note' || frame().pick === card.id) return;
    followPath(board(), activeStage(), card.id);
    selectedByStage.clear();
    enqueueSave();
  }

  function pick(id, revisionID) {
    const card = named(id);
    if (!card || card.kind === 'note' || !card.revisions.some((r) => r.id === (revisionID || card.revisionId))) return;
    edit(() => {
      card.revisionId = revisionID || card.revisionId;
      if (board().gates) followPath(board(), activeStage(), id);
      else frame().pick = id;
      selection = new Set([id]);
    }, 'Preferred revision selected');
  }

  function moveCardKeyboard(dx, dy) {
    if (!selection.size) return;
    edit(() => {
      const selected = selectedCards();
      for (const card of selected) { card.x += dx; card.y += dy; }
      for (const note of currentCards()) {
        if (note.pin && selection.has(note.pin.cardId) && !selection.has(note.id)) { note.x += dx; note.y += dy; }
      }
    });
  }

  function closeDialog() {
    if (dialog.open) dialog.close();
    libraryMount?.destroy();
    libraryMount = null;
    dialogID = null;
    if (refreshDeferred) queueMicrotask(refreshHeaders);
  }

  function modal({ title, description = '', body = '', footer = '', css = '', id = '', onSubmit, dock = false }) {
    closeDialog();
    dialog.className = `sb-dialog ${css}`;
    dialogID = id;
    dialogSubmit = onSubmit;
    const wrapper = dock ? 'div' : 'form';
    dialog.innerHTML = `<${wrapper}><header class="sb-dialog-head"><div><h2 id="sb-dialog-title">${esc(title)}</h2>${description ? `<p>${esc(description)}</p>` : ''}</div>${button('close', 'Close', 'close', { css: 'sb-quiet', iconOnly: true })}</header><div class="sb-dialog-body">${body}<p class="sb-error" role="alert" hidden></p></div>${footer ? `<footer class="sb-dialog-footer">${footer}</footer>` : ''}</${wrapper}>`;
    dialog.setAttribute('aria-labelledby', 'sb-dialog-title');
    if (dock) dialog.show();
    else dialog.showModal();
    dialog.querySelector('[autofocus]')?.focus();
  }

  function submitButton(label) { return `<button type="submit" class="sb-btn sb-primary">${esc(label)}</button>`; }

  function failDialog(error) {
    const alert = dialog.querySelector('.sb-error');
    if (!alert) return;
    alert.textContent = error?.message || String(error);
    alert.hidden = false;
  }

  function openNewBoard(parentCard = null, preferred = 'asset') {
    const parentBoard = board();
    const parent = parentCard ? { boardId: parentBoard.id, stage: activeStage(), cardId: parentCard.id,
      revisionId: parentCard.revisionId, snapshot: duplicate(activeRevision(parentCard)) } : null;
    const templates = data.templates || [];
    const recipes = Object.entries(gates.modes).map(([key,label]) =>
      `<optgroup label="${label}"><option value="${key}"${key===preferred?' selected':''}>${label}</option>` +
      (key==='asset' ? '<option value="prop">Asset Build · Static prop</option><option value="character">Asset Build · Character</option>' : '') +
      templates.filter(t=>t.mode===key).map(t=>`<option value="${esc(t.id)}">${esc(t.title)}</option>`).join('') + '</optgroup>').join('');
    modal({ title: parent ? 'Open as storyboard' : 'New storyboard', description: parent ? 'The new board inherits the selected reference and this board’s brief.' : 'Choose the production steps for this work.',
      body: `<label>Name<input name="name" type="text" required maxlength="100" value="${esc(parentCard?.caption || '')}" autofocus></label><label>Mode and template<select name="recipe">${recipes}</select></label><label>Board brief<textarea name="brief" maxlength="4000">${esc(parent ? parentBoard.brief : '')}</textarea></label>`, footer: submitButton('Create storyboard'),
      onSubmit(values) {
        const title = trim(values.get('name'));
        if (!title) throw new Error('Enter a board name.');
        const key = values.get('recipe') || 'asset';
        const custom = templates.find(t=>t.id===key);
        const setup = custom ? gates.copyTemplate(custom,uid) : gates.template(key);
        const record = gates.install({id:uid(),title,recipe:setup.mode,brief:trim(values.get('brief')),parent},setup);
        closeDialog();
        edit(() => {
          leaveMap();
          data.boards.push(record);
          data.activeBoard = record.id;
          overview = false;
          selection = new Set();
          focusBoard();
        }, 'Storyboard created');
      },
    });
  }

  function openBrief() {
    const target = board();
    modal({ title: 'Board brief', body: `<label>Board name<input name="title" type="text" required maxlength="100" value="${esc(target.title)}"></label><label>Art direction and constraints<textarea name="brief" maxlength="4000" autofocus>${esc(target.brief)}</textarea></label>`, footer: submitButton('Save brief'),
      onSubmit(values) {
        const title = trim(values.get('title'));
        if (!title) throw new Error('Enter a board name.');
        closeDialog();
        edit(() => { target.title = title; target.brief = trim(values.get('brief')); }, 'Board brief updated');
      },
    });
  }

  function writeNote(card) {
    if (selection.size !== 1 || !selection.has(card.id)) selectCard(card.id);
    const field = section()?.querySelector(`[data-sb-card="${CSS.escape(card.id)}"] textarea`);
    field?.focus({ preventScroll: true });
  }

  function addNote(point) {
    const owner = selectedCards().find(item => item.kind !== 'note');
    const card = { id: uid(), kind: 'note', ...(point || placement()), w: 227, h: 150, caption: 'Note', text: '' };
    if (owner && branchOf(frame(), owner)) card.branch = owner.branch;
    resetTools();
    hand = listMode = false;
    edit(() => {
      currentCards().push(card);
      selection = new Set([card.id]);
    });
    showAddedCard(card);
    writeNote(card);
  }

  // Keep the native caret and text undo while typing. The board sees one edit per focus session.
  root.addEventListener('input', event => {
    const field = event.target;
    if (!field.matches('.sb-note-body')) return;
    const card = named(field.closest('[data-sb-card]').dataset.sbCard);
    if (!card || card.text === field.value) return;
    if (!field.dataset.editing) {
      pushUndo(duplicate(data));
      field.dataset.editing = 'true';
    }
    card.text = field.value;
    enqueueSave(300);
  });
  root.addEventListener('focusout', event => {
    if (event.target.matches('.sb-note-body')) delete event.target.dataset.editing;
  });
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !event.target.matches('.sb-note-body')) return;
    event.preventDefault();
    event.target.closest('[data-sb-card]').focus({ preventScroll: true });
  });

  function noteSettings(card) {
    const items = candidates();
    const choices = items.map((item) => `<option value="${esc(item.id)}"${card?.pin?.cardId === item.id ? ' selected' : ''}>${esc(item.caption)}</option>`).join('');
    modal({ title: 'Note settings', body: `<label>Label<input name="label" type="text" maxlength="50" value="${esc(card?.caption || 'Note')}"></label>${items.length ? `<label>Pin to current revision<select name="pin"><option value="">Unpinned</option>${choices}</select></label>` : ''}<label class="sb-check"><input name="share" type="checkbox"${card?.private !== true ? ' checked' : ''}><span>Include in the agent brief</span></label>${frame().branches?.length || card?.global ? `<label class="sb-check"><input name="global" type="checkbox"${card?.global ? ' checked' : ''}><span>Applies to every direction</span></label>` : ''}`, footer: submitButton('Save settings'),
      onSubmit(values) {
        const pin = named(values.get('pin'));
        const samePin = card?.pin?.cardId === pin?.id ? card?.pin : null;
        closeDialog();
        edit(() => {
          card.caption = trim(values.get('label')) || 'Note';
          card.private = !values.has('share');
          if (values.has('global')) card.global = true; else delete card.global;
          card.pin = samePin || (pin && { cardId: pin.id, revisionId: pin.revisionId }) || null;
        }, 'Note settings updated');
      },
    });
  }

  function openStageSettings() {
    const stage = activeStage();
    modal({ title: `${info().label} settings`, body: `${frame().approvals?.length ? button('history', 'Decision history', 'history') : ''}${!board().gates && runsStep(stage) ? buildChoice(stage) : ''}${canStart(stage) ? button('agent', 'Custom agent request', 'sparkle') : ''}` });
  }

  async function readUpload(file) {
    const response = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Could not copy ${file.name} into drafts.`);
    return result;
  }

  function openUpload({ files = [], point } = {}) {
    const toBoard = board();
    const toStage = toBoard.stage;
    const sample = toBoard.sample && toStage === 'whitebox';
    const queued = Array.from(files);
    const names = queued.length ? `<p>${esc(queued.map((file) => file.name).join(', '))}</p>` : '';
    modal({ title: info().add, description: 'Local files are copied into Hoard drafts. Library assets are linked by reference.',
      body: `${names}${queued.length ? '' : `<label>Files<input type="file" name="files" accept="${DRAFT_FORMATS}" multiple><span class="sb-fieldhint">Images, video, Blender, GLB, FBX, OBJ or ZIP. Up to 100 MB per file.</span></label>`}${sample ? `<div class="sb-inline">${button('sample-blockout', 'Add illustrative blockout', 'cube')}</div>` : ''}`, footer: `${!queued.length ? button('library', 'Open library', 'library') : ''}${submitButton('Copy into drafts')}`,
      async onSubmit(values) {
        const chosen = queued.length ? queued : values.getAll('files').filter((file) => file.size > 0);
        if (!chosen.length) throw new Error('Choose a file to add.');
        if (chosen.some((file) => file.size > 100 * 1024 * 1024)) throw new Error('Choose files under 100 MB each.');
        const results = await Promise.allSettled(chosen.map(readUpload));
        const successful = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
        const errors = results.filter((result) => result.status === 'rejected');
        if (successful.length) createCandidates(successful, { point, toBoard: data.boards.find((entry) => entry.id === toBoard.id), toStage });
        if (errors.length) {
          const failed = chosen.filter((_, i) => results[i].status === 'rejected');
          if (successful.length) openUpload({ files: failed, point });
          throw new Error(errors.map((result) => result.reason.message).join(' '));
        }
        closeDialog();
      },
    });
  }

  async function openLibrary() {
    modal({ title: 'Library', description: 'Drag an asset onto the board or use Add to board.',
      body: '<div class="sb-library-host"></div>', css: 'sb-drawer sb-library-drawer', id: 'library', dock: true });
    const target = dialog.querySelector('.sb-library-host');
    const mounted = await mountCollections(target, { compact: true, sendToBoard: addItem });
    if (target.isConnected && dialog.open) libraryMount = mounted;
    else mounted.destroy();
  }

  function openCard(card) {
    if (!card) return;
    if (card.kind === 'note') { noteSettings(card); return; }
    const savedRevision = activeRevision(card);
    const rev = liveRevision(savedRevision);
    const pinned = activeApproval(frame());
    const pinnedRevision = pinned?.revisionId === savedRevision.id ? pinned.snapshot.revision : null;
    const changed = assetChanged(savedRevision) || approvalAssetChanged(pinnedRevision ? pinned : null) ||
      !!(savedRevision.asset && savedRevision.sha256 && verifiedHashes.has(savedRevision.asset.uid) &&
        savedRevision.sha256 !== verifiedHashes.get(savedRevision.asset.uid));
    const revisionRows = timelineMarkup(cardTimeline(frame(), card, { summarize: spatial3dSummary, stale, applies: (cardId, revisionId) => appliedLines(applyJobs, board().id, cardId, revisionId) }),
      { esc, button, dateLabel, thisCard: card, preview: (revision, row) => preview(historicalRevision(named(row?.cardId) || card, revision, row?.approvalId)) });
    const source = safeURL(rev.url);
    const asset = rev.asset;
    const restoreLabel = frame().pick === card.id ? 'Preferred' : 'Make preferred';
    modal({ title: card.caption, description: 'Card details and revision history', id: 'card',
      body: `${preview(rev, { controls: true, label: card.caption, height: 190 })}<label>Card caption<input type="text" name="caption" maxlength="120" required value="${esc(card.caption)}"></label><section class="sb-asset" data-sb-asset hidden></section><dl class="sb-details-list">${laneDetail(card)}<dt>Type</dt><dd>${esc(rev.kind)}</dd>${asset ? `<dt>Original name</dt><dd>${esc(asset.name)}</dd>${asset.path || asset.id ? `<dt>Source</dt><dd>${esc(asset.path || asset.id)}</dd>` : ''}${asset.offline ? '<dt>Availability</dt><dd>Offline</dd>' : ''}` : ''}${changed ? '<dt>Source version</dt><dd>Changed since this revision was recorded</dd>' : ''}${Number.isFinite(rev.time) ? `<dt>Time pin</dt><dd>${rev.time.toFixed(2)} s${rev.notes ? ' · ' + esc(rev.notes) : ''}</dd>` : ''}${source ? `<dt>File</dt><dd><a href="${esc(source)}" target="_blank" rel="noopener">Open draft file</a></dd>` : ''}${rev.sha256 || pinnedRevision?.sha256 ? `<dt>SHA-256</dt><dd>${esc(rev.sha256 || pinnedRevision.sha256)}</dd>` : ''}${rev.jobId ? `<dt>Agent job</dt><dd>${esc(rev.jobId)}</dd>` : ''}${rev.spatial3d ? `<dt>3D review</dt><dd>${esc(spatial3dSummary(rev.spatial3d) || 'Empty')}${safeURL(rev.spatial3d.view) ? ` · <a href="${esc(safeURL(rev.spatial3d.view))}" target="_blank" rel="noopener">Annotated view</a>` : ''}${modelURL(rev) ? ` ${button('focus3d', 'Open review', '', { css: 'sb-quiet', value: card.id })}` : ''}</dd>` : ''}</dl><div class="sb-inline">${button('pick', restoreLabel, 'check', { value: card.id, disabled: frame().pick === card.id })}${laneOf(frame(), card) !== MAIN ? button('replace-main', 'Replace in Main', 'check', { value: card.id }) : ''}${asset && !asset.offline ? button('verify-source', 'Verify source', 'check', { value: card.id }) : ''}${changed ? button('refresh-source', 'Add current source revision', 'history', { value: card.id }) : ''}${button('move-placement', 'Move placement', 'expand', { value: card.id })}${button('child', 'Open as storyboard', 'arrow', { value: card.id })}</div>${revisionRows}`,
      footer: `${button('remove-one', 'Remove from board', '', { css: 'sb-danger', value: card.id })}${submitButton('Save caption')}`,
      onSubmit(values) {
        const caption = trim(values.get('caption'));
        if (!caption) throw new Error('Enter a caption.');
        closeDialog();
        edit(() => { card.caption = caption; }, 'Card caption updated');
      },
    });
    showIdentity(card, board().id, activeStage());
  }

  // The permanent asset behind this placement. Captions and positions belong to the card.
  async function showIdentity(card, boardId, stage) {
    const slot = dialog.querySelector('[data-sb-asset]');
    if (!slot) return;
    const query = new URLSearchParams({ board: boardId, stage, card: card.id });
    let asset;
    try {
      const response = await fetch(`/api/assets?${query}`);
      asset = response.ok ? await response.json() : null;
    } catch { asset = null; }
    if (!slot.isConnected || dialogID !== 'card') return;
    if (!asset?.id) {
      slot.innerHTML = `<p class="sb-asset-note">${esc(saving || pendingSave ? 'An asset identity is assigned when this board is saved.' : 'No asset identity yet.')}</p>`;
      slot.hidden = !(saving || pendingSave);
      return;
    }
    const states = { approved: 'Approved', changes_pending: 'Draft changes', needs_review: 'Needs review', draft: 'Draft', unplaced: 'Not on a board' };
    const roles = { concept_art: 'Concept art', image: 'Image', blender_source: 'Blender source', blender_object: 'Blender object', source_mesh: 'Source mesh', preview_3d: '3D preview', unreal: 'Unreal', material: 'Material', texture: 'Texture', animation: 'Animation', vfx: 'VFX', capture: 'Capture', archive: 'Archive', other: 'Other' };
    const version = (n) => n ? `V${n}` : '—';
    const branches = asset.placements.filter((p) => p.board !== boardId);
    const model = asset.preview;
    const size = model?.stats?.bounds?.dimensions;
    const previewRow = !model ? '' : model.status === 'ready'
      ? `<dt>3D preview</dt><dd>${esc([model.stats?.triangles != null ? `${model.stats.triangles.toLocaleString()} triangles` : '', size ? `${size.map((v) => (+v).toFixed(2)).join(' × ')} m (W × D × H)` : ''].filter(Boolean).join(' · ') || 'Ready')}${model.glb ? ` · <a href="${esc(safeURL(model.glb))}" target="_blank" rel="noopener" download>GLB</a>` : ''}${boardId === board().id && stage === activeStage() ? ` ${button('focus3d', 'Open in 3D Focus', '', { css: 'sb-quiet', value: card.id })}` : ''}</dd>`
      : `<dt>3D preview</dt><dd>${esc({ queued: 'Waiting to generate', working: 'Generating…', unavailable: 'Install Blender and restart Hoard to generate it', failed: model.error || 'Failed' }[model.status] || model.status)}${model.status === 'failed' ? ' <button type="button" class="sb-btn sb-quiet" data-sb-retry-preview>Retry</button>' : ''}</dd>`;
    const views = model?.status === 'ready' ? Object.entries(model.views || {}).map(([name, url]) => `<figure><img alt="${esc(name)} view" src="${esc(safeURL(url))}"><figcaption>${esc(name[0].toUpperCase() + name.slice(1))}</figcaption></figure>`).join('') : '';
    slot.innerHTML = `<div class="sb-asset-head"><strong>${esc(asset.name)}</strong><span class="sb-asset-status" data-status="${esc(asset.status)}">${esc(states[asset.status] || asset.status)}</span></div><dl class="sb-details-list"><dt>Asset type</dt><dd>${esc(asset.type)}</dd><dt>Current asset revision</dt><dd>${version(asset.currentRevision)}</dd><dt>Approved asset revision</dt><dd>${version(asset.approvedRevision)}</dd>${asset.phaseLabel ? `<dt>Production phase</dt><dd>${esc(asset.phaseLabel)}</dd>` : ''}${asset.representationList.length ? `<dt>Representations</dt><dd>${esc([...new Set(asset.representationList.map((r) => roles[r.role] || r.role))].join(', '))}</dd>` : ''}${branches.length ? `<dt>Also on</dt><dd>${esc(branches.map((p) => `${p.boardTitle || 'Board'} · ${p.stageLabel || p.stage}`).join(', '))}</dd>` : ''}${asset.dependencies.length ? `<dt>Depends on</dt><dd>${esc(asset.dependencies.map((d) => d.name).join(', '))}</dd>` : ''}${previewRow}</dl>${views ? `<div class="sb-asset-views">${views}</div>` : ''}${asset.locked ? '<p class="sb-asset-note">Locked · Unlock in Library → Hoard assets</p>' : `<div class="sb-inline"><input type="text" name="assetName" maxlength="120" aria-label="Asset name" value="${esc(asset.name)}"><button type="button" class="sb-btn" data-sb-rename-asset>Rename asset</button></div>`}`;
    slot.hidden = false;
    slot.querySelector('[data-sb-retry-preview]')?.addEventListener('click', async () => {
      try {
        const response = await fetch(`/api/previews/${encodeURIComponent(model.digest)}/retry`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'The preview could not be queued.');
        void refreshPreviews();
        if (slot.isConnected) showIdentity(card, boardId, stage);
      } catch (error) { failDialog(error); }
    });
    if (model && (model.status === 'queued' || model.status === 'working')) {
      setTimeout(() => { if (slot.isConnected && dialogID === 'card') showIdentity(card, boardId, stage); }, 4000);
    }
    slot.querySelector('[data-sb-rename-asset]')?.addEventListener('click', async () => {
      const name = trim(slot.querySelector('[name=assetName]').value);
      if (!name || name === asset.name) return;
      try {
        const response = await fetch(`/api/assets/${encodeURIComponent(asset.id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'The asset could not be renamed.');
        announce('Asset renamed. Card captions and files are unchanged.');
        if (slot.isConnected) showIdentity(card, boardId, stage);
      } catch (error) { failDialog(error); }
    });
  }

  function movePlacement(card) {
    if (!card) return;
    modal({ title: 'Move placement', body: `<label>Horizontal position<input type="number" name="x" value="${Math.round(card.x)}" required autofocus></label><label>Vertical position<input type="number" name="y" value="${Math.round(card.y)}" required></label>`, footer: submitButton('Move placement'),
      onSubmit(values) {
        const x = Number(values.get('x'));
        const y = Number(values.get('y'));
        const dx = x - card.x;
        const dy = y - card.y;
        closeDialog();
        selection = new Set([card.id]);
        moveCardKeyboard(dx, dy);
        fitView();
      },
    });
  }

  function compareCards(entries, { labels } = {}) {
    if (entries.length !== 2 || entries.some(({ revision }) => !revision)) return;
    const html = entries.map(({ card, revision, media }, i) => `<div class="sb-compare-tile">${preview(media || liveRevision(revision), { controls: true, label: card.caption, ...(media?.unverified && { fallback: 'Only the fingerprint of this version is kept' }) })}<h3>${labels ? esc(labels[i]) : `${esc(card.caption)}${card.revisions.length > 1 ? ` · v${card.revisions.findIndex(r => r.id === revision.id) + 1}` : ''}`}</h3><span class="sb-card-type">${esc(revision.kind)}</span>${button('compare-pick', 'Make preferred', 'check', { css: 'sb-primary', value: `${card.id}:${revision.id}` })}</div>`).join('');
    modal({ title: 'Compare drafts', description: 'View both options at the same scale.', css: 'sb-wide', id: 'compare',
      body: `<div class="sb-compare-grid">${html}</div><label class="sb-compare-zoom">Preview zoom<input name="zoom" type="range" min="1" max="3" value="1" step=".05"></label>` });
    const videos = [...dialog.querySelectorAll('video')];
    let syncing = false;
    const syncPlayback = (source, update) => {
      if (syncing) return;
      syncing = true;
      for (const other of videos.filter((v) => v !== source)) update(other);
      syncing = false;
    };
    for (const video of videos) {
      video.addEventListener('seeking', () => syncPlayback(video, (other) => {
        if (Number.isFinite(other.duration) && Math.abs(other.currentTime - video.currentTime) > .08) other.currentTime = Math.min(other.duration, video.currentTime);
      }));
      video.addEventListener('play', () => syncPlayback(video, (other) => { if (other.paused) void other.play().catch(() => {}); }));
      video.addEventListener('pause', () => syncPlayback(video, (other) => { if (!other.paused) other.pause(); }));
    }
  }

  // ----- revision timeline (1.20) -----
  let timelineOrder = [];
  // A timeline key `card:revision` as { card, revision }: a revision on a card of this phase, else the copy kept with
  // one of its approvals (marked snapshot).
  // one of its approvals (marked snapshot). A key with a third part names that approval exactly (20-B).
  function timelineEntry(key) {
    const [cardId, revisionId, approvalId] = String(key).split(':');
    const card = named(cardId);
    if (!card || card.kind === 'note') return null;
    const kept = (a) => a.cardId === cardId && a.revisionId === revisionId && a.snapshot?.revision?.id === revisionId;
    const approval = approvalId ? frame().approvals.find((a) => a.id === approvalId && kept(a)) : [...frame().approvals].reverse().find(kept);
    const onCard = !approvalId && card.revisions.find((r) => r.id === revisionId);
    const revision = onCard || approval?.snapshot?.revision;
    if (!revision) return null;
    return { card, approvalId: onCard ? '' : approval.id, revision: onCard ? revision : { ...revision, snapshot: true, approvalId: approval.id } };
  }
  // The file of a revision as it was (20-A). A UID-linked source can change under the same id, so an older revision
  // uses the bytes or preview retained with an approval of exactly that revision. Without them, and once the source
  // has changed, only the fingerprint is known: the revision is marked unverified and no live file stands in for it.
  function historicalRevision(card, revision, approvalId = '', phase = frame()) {
    if (!revision?.asset) return revision;
    const approvals = (phase?.approvals || []).filter((a) => a.cardId === card.id && a.revisionId === revision.id && a.snapshot?.revision);
    const approval = (approvalId && approvals.find((a) => a.id === approvalId)) || approvals.at(-1);
    const kept = approval?.snapshot?.revision;
    const retained = safeURL(kept?.url) && kept.url !== revision.url ? kept.url : '';
    const still = safeURL(kept?.preview) || (retained && /\.(jpe?g|png|gif|webp)$/i.test(retained) ? retained : '');
    if (retained || still) return { ...revision, ...(retained && { url: retained }), ...(still && { preview: still }), retained: true, asset: { ...revision.asset, thumb: false } };
    const verified = verifiedHashes.get(revision.asset.uid);
    const changed = assetChanged(revision) || !!(revision.sha256 && verified && verified !== revision.sha256);
    if (changed) return { ...revision, unverified: true, asset: { ...revision.asset, thumb: false } };
    return liveRevision(revision);
  }
  // Version, lane and approval for either side of a comparison.
  function timelineLabel({ card, revision }) {
    const lane = frame().branches?.length ? ` (${laneLabel(frame(), card)})` : '';
    const active = activeApproval(frame());
    const approved = active?.cardId === card.id && active.revisionId === revision.id && (!revision.snapshot || revision.approvalId === active.id);
    const media = historicalRevision(card, revision, revision.approvalId);
    return `${card.caption || 'Untitled'}${lane} · ${revisionLabel(board(), activeStage(), card, revision)}${approved && stale(active) ? ' · needs review' : ''}${media?.unverified ? ' · only the fingerprint is kept' : media?.retained ? ' · retained copy' : ''}`;
  }
  // Compare two revisions: models in 3D Focus (the newer one as A), images side by side.
  function compareTimeline(first, second) {
    const a = timelineEntry(first), b = timelineEntry(second);
    if (!a || !b) throw new Error('One of these revisions is no longer on the board.');
    const model = (entry) => !!modelURL(liveRevision(entry.revision));
    if (model(a) || model(b)) {
      const [left, right] = model(a) ? [a, b] : [b, a];
      closeDialog();
      void openFocus3d(left.card, { revision: left.revision, compareWith: right });
      return;
    }
    compareCards([a, b].map((entry) => ({ ...entry, media: historicalRevision(entry.card, entry.revision, entry.approvalId) })), { labels: [timelineLabel(a), timelineLabel(b)] });
  }
  // Show an earlier revision on the card. Approvals and the preferred card stay as they are.
  function showVersion(cardId, revisionId) {
    const card = named(cardId);
    if (!card || !card.revisions.some((r) => r.id === revisionId)) return;
    closeDialog();
    edit(() => { card.revisionId = revisionId; selection = new Set([card.id]); }, `v${versionOf(card, revisionId)} shown on ${card.caption}`);
  }
  // Restore a revision (of this card, kept with an approval, or from before a branch) as a new draft on top.
  function restoreRevision(cardId, sourceId, revisionId, approvalId = '') {
    const card = named(cardId);
    const entry = timelineEntry(`${sourceId}:${revisionId}${approvalId ? `:${approvalId}` : ''}`);
    if (!card || !entry) throw new Error('This revision is no longer on the board.');
    // Restore the file as it was: retained bytes when the linked source changed; never the live file in its place (20-A).
    const media = historicalRevision(entry.card, entry.revision, entry.approvalId);
    if (media?.unverified) throw new Error('Only the fingerprint of this version is kept; its file has changed since. Add the file you want as a new revision instead.');
    const { snapshot, approvalId: kept, retained, ...revision } = media ? { ...media, asset: entry.revision.asset } : entry.revision;
    closeDialog();
    let made;
    edit(() => {
      made = restoredDraft(card, revision, { id: uid(), stamp: stamp(), from: { cardId: entry.card.id, ...(entry.approvalId && { approvalId: entry.approvalId }) } });
      if (entry.card !== card) made.notes = entry.approvalId ? `Restored from the approval snapshot of ${entry.card.caption || 'the source'}` : `Restored from ${entry.card.caption || 'the source'} v${versionOf(entry.card, revisionId)}`;
      card.revisions.push(made);
      card.revisionId = made.id;
      selection = new Set([card.id]);
    }, 'Restored as a new draft. Earlier revisions and approvals are unchanged');
    return made;
  }

  function dependencies() {
    const target = board();
    const stage = activeStage();
    if (target.gates) return inputsFor(stage,target).map(item=>item.pin);
    const prior = stageKeys(target).slice(0, stageKeys(target).indexOf(stage));
    const pins = prior.flatMap((id) => {
      const accepted = activeApproval(target.frames[id]);
      return accepted ? [{ boardId: target.id, stage: id, cardId: accepted.cardId, revisionId: accepted.revisionId }] : [];
    });
    return target.parent ? [...pins, { ...target.parent, cardOnly: true }] : pins;
  }

  async function snapshotAsset(revision, checkOnly = false) {
    const response = await fetch('/api/snapshot', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: revision.asset.uid, checkOnly }) });
    const snapshot = await response.json();
    if (!response.ok) throw new Error(snapshot.error || 'The source cannot be read.');
    return snapshot;
  }

  const verifiedHashes = new Map();

  function approvalAssetChanged(approval) {
    const rev = approval?.snapshot?.revision;
    return !!(rev?.asset && verifiedHashes.has(rev.asset.uid) && rev.sha256 !== verifiedHashes.get(rev.asset.uid)) || assetChanged(rev);
  }

  function openApproval() {
    const target = board();
    const stage = activeStage();
    const stageInfo = info();
    const selected = pickedCard();
    const revision = pickedRevision();
    if (!selected || !revision) return;
    if (target.parent && parentRevision(target.parent)?.id !== target.parent.revisionId) return reviewParent();
    const failures = revision.assessment?.passed===false ? [revision.assessment.summary] : [];
    const facts = gates.modelFacts(revision.modelStats);
    const missing = gates.missingParts(target, revision, frame());
    const override = failures.length ? `<label class="sb-check"><input type="checkbox" name="override" required>Approve despite failed checks · ${esc(failures.join(' · '))}</label>` : '';
    if (frameRunning(frame())) throw Error('Wait for the current job before approving.');
    const currentFrame = frame();
    const pins = dependencies();
    const continuing = target.flow?.path[0] === stage;
    const next = target.gates ? null : stageKeys(target)[stageKeys(target).indexOf(stage) + 1];
    const previous = activeApproval(currentFrame);
    const changedInputs = previous && stale(previous);
    const key = JSON.stringify(pins.map(pin => [pin.stage, pin.cardId, pin.revisionId]));
    const savedFor = currentFrame.checkInputs?.[revision.id];
    const checkValues = (savedFor ? savedFor !== key : changedInputs) ? {} : currentFrame.evidence[revision.id] || {};
    const downstream = stageKeys(target).slice(stageKeys(target).indexOf(stage) + 1)
      .filter(id => activeApproval(target.frames[id]));
    const impact = downstream.length && previous && (previous.cardId !== selected.id || previous.revisionId !== revision.id)
      ? `<p class="sb-warning">Changing this choice keeps your existing drafts. Review ${esc(downstream.map(id => detailsFor(id).label).join(', '))} again before handoff.</p>` : '';
    const unresolved = pins.filter((dep) => {
      if (dep.cardOnly) return false;
      return stale(activeApproval(target.frames[dep.stage]));
    });
    const canGenerate = !target.gates && runsStep(next);
    const busy = canGenerate && target.frames[next].run && !target.frames[next].run.error;
    const newTake = canGenerate && !busy && !stepEmpty(next);
    const nextLabel = next && detailsFor(next).label.toLowerCase();
    let handoff = '';
    if (busy) {
      handoff = `<p>A ${esc(nextLabel)} job is already running. Approval will keep that job and its original inputs. Use Redo afterwards to generate from this approval.</p>`;
    } else if (newTake) {
      handoff = `<p>Generate a new ${esc(nextLabel)} from this approval using your connected agent. Existing drafts stay on the board. Choose Approve only to skip generation.</p>${buildChoice(next)}`;
    } else if (canGenerate) {
      handoff = `<label class="sb-check"><input type="checkbox" name="makeStep" value="1" checked><span>Generate the ${esc(nextLabel)} now using your connected agent</span></label>${buildChoice(next)}`;
    } else if (!target.gates && next && typeof openAgent === 'function') {
      handoff = `<label class="sb-check"><input type="checkbox" name="handoffAgent" value="1" checked><span>Open Ask agent for ${esc(detailsFor(next).label)} after approval</span></label>`;
    }
    const approveButton = newTake
      ? `<button type="submit" class="sb-btn sb-primary" value="generate">Approve &amp; generate ${esc(nextLabel)}</button><button type="submit" class="sb-btn" value="only">Approve only</button>`
      : submitButton(continuing ? 'Approve & continue' : stage === 'concept' && next === 'whitebox' ? 'Approve and open whitebox' : stageInfo.accept);
    const previewOnly = target.sample && stage === 'whitebox' && revision.url === '/storyboard-art/whitebox.jpg';
    let captured;
    const checks = stageInfo.checks.map((check) => `<label class="sb-check"><input type="checkbox" name="check" value="${esc(check)}"${checkValues[check] ? ' checked' : ''}><span>${esc(check)}</span></label>`).join('');
    modal({ title: stageInfo.accept, description: `${selected.caption} · v${selected.revisions.indexOf(revision) + 1}`,
      body: `${impact}${override}${facts ? '<p>'+esc(facts)+'</p>' : ''}${missing.length ? '<p class="sb-warning">Missing or renamed since the model this was made from: '+esc(missing.join(', '))+'</p>' : ''}${gates.measurements[stageInfo.kind] ? '<p>'+esc(revision.assessment?.summary || 'Measurement unverified · No measured result recorded.')+'</p>' : ''}${checks}${previewOnly ? '<p>This blockout illustrates the layout. Record measured checks against your own working blockout.</p>' : ''}${unresolved.length ? `<p>Review the earlier ${esc(unresolved.map((dep) => detailsFor(dep.stage).label.toLowerCase()).join(', '))} decision first.</p>` : ''}<label>${stage === 'concept' ? 'What should stay?' : 'Decision notes and measured evidence'}<textarea name="rationale" maxlength="4000" placeholder="${stage === 'concept' ? 'Keep the doorway visible from the first step.' : 'Record the capture, dimensions and entry points.'}"></textarea></label>${next ? `<p>Approval saves this revision and opens ${esc(detailsFor(next).label)}.</p>${handoff}` : '<p>Approval saves this revision to the storyboard.</p>'}${revision.asset ? '<p>Hoard will fingerprint the source. When copying is available, a retained snapshot keeps the approved file accessible.</p>' : ''}`,
      footer: `${stageInfo.checks.length ? button('save-checks', 'Save checks') : ''}${approveButton}`,
      id: 'approval',
      async onSubmit(values, form, submit) {
        const generate = canGenerate && !busy && (newTake ? submit?.getAttribute('value') === 'generate' : values.get('makeStep') === '1');
        const selectedChecks = new Set(values.getAll('check'));
        if (unresolved.length || earlierBlocker(stage,target)) throw new Error('Review the earlier stage before approving this revision.');
        if (failures.length && !values.has('override')) throw Error('Confirm the failed checks to override them.');
        if (stageInfo.checks.some((check) => !selectedChecks.has(check))) throw new Error('Complete all required checks before approving.');
        if (liveRevision(revision).asset?.offline) throw new Error('Reconnect the source before approving this revision.');
        if (assetChanged(revision)) throw new Error('Add the changed source as a new revision before approving.');
        if (revision.asset && !captured) {
          captured = await snapshotAsset(revision);
          verifiedHashes.set(revision.asset.uid, captured.sha256);
          const earlier = currentFrame.approvals.find((old) => old.revisionId === revision.id)?.snapshot.revision.sha256;
          if (earlier && earlier !== captured.sha256) {
            captured = null;
            throw new Error('The source has changed. Add its current bytes as a new revision from card Details.');
          }
          if (captured.referenceOnly) {
            form.querySelector('button[type=submit]').textContent = 'Approve fingerprint';
            throw new Error('Hoard can retain the fingerprint and preview for this source. Click Approve fingerprint to continue with the original file as a dependency.');
          }
        }
        if (!dialog.open || dialogID !== 'approval' || dialog.querySelector('form') !== form ||
            target !== board() || stage !== activeStage() || revision !== pickedRevision()) return;
        if (earlierBlocker(stage,target) || JSON.stringify(dependencies()) !== JSON.stringify(pins)) {
          throw new Error('Inputs changed. Reopen this decision before approving.');
        }
        const checks = Object.fromEntries(stageInfo.checks.map((check) => [check, selectedChecks.has(check)]));
        const rationale = trim(values.get('rationale'));
        const frozen = duplicate({ ...revision, ...(captured || {}), asset: revision.asset });
        const notes = laneNotes(currentFrame, laneOf(currentFrame, selected), revision.id);
        const approval = { id: uid(), cardId: selected.id, revisionId: revision.id, rationale, checks, ...(failures.length && {overriddenChecks:failures}),
          dependencies: pins, created: stamp(), snapshot: { caption: selected.caption, revision: frozen,
            brief: target.brief, notes: duplicate(notes) } };
        closeDialog();
        edit(() => {
          currentFrame.evidence[revision.id] = checks;
          (currentFrame.checkInputs ??= {})[revision.id] = key;
          currentFrame.approvals.push(approval);
          currentFrame.approvalId = approval.id;
          delete currentFrame.passed;
          if (next) {
            target.stage = next;
            target.frames[next].collapsed = false;
            selection = new Set();
            focusBoard();
          }
        }, canGenerate && !generate ? `${stageInfo.label} approved · No new job started` : `${stageInfo.label} decision saved`);
        // The approval above moved the board to the next stage, so this opens Ask agent there.
        if (next && values.get('handoffAgent') === '1' && typeof openAgent === 'function') {
          openAgentForStage();
        }
        if (continuing && target.flow?.path[0]===stage) finishGate(target);
        else if (generate) void makeStep(next);
      },
    });
    // Nothing to check, so opening the next step is one click. A problem keeps the dialog open and explains it.
    if (!failures.length && !stageInfo.checks.length && !impact && canGenerate && !busy && !newTake) dialog.querySelector('form').requestSubmit();
  }

  function saveChecks() {
    if (dialogID !== 'approval' || !pickedRevision()) return;
    const target = frame();
    const revisionID = pickedRevision().id;
    const values = new FormData(dialog.querySelector('form'));
    const picked = new Set(values.getAll('check'));
    closeDialog();
    edit(() => {
      (target.checkInputs ??= {})[revisionID] = JSON.stringify(dependencies().map(pin => [pin.stage, pin.cardId, pin.revisionId]));
      target.evidence[revisionID] = Object.fromEntries(info().checks.map((check) => [check, picked.has(check)]));
    }, 'Checks saved for this revision');
  }

  function decisionHistory() {
    const entries = [...frame().approvals].reverse();
    const rows = entries.map((entry) => {
      const current = entry.id === frame().approvalId && frame().pick === entry.cardId && pickedRevision()?.id === entry.revisionId;
      return `<div class="sb-history-item">${preview(entry.snapshot.revision)}<div class="sb-history-copy"><strong>${esc(entry.snapshot.caption)}</strong><span>${esc(dateLabel(entry.created))}</span>${entry.rationale ? `<span>${esc(entry.rationale)}</span>` : ''}</div>${button('restore-decision', current ? 'Current' : 'Restore', '', { disabled: current, value: entry.id })}</div>`;
    }).join('');
    modal({ title: 'Decision history', body: rows || '<p>Stage approvals will appear here.</p>' });
  }

  function restoreDecision(id) {
    const source = frame().approvals.find((entry) => entry.id === id);
    if (!source) return;
    if (stale(source) || earlierBlocker(activeStage())) throw new Error('Inputs have changed. Choose this revision on the board and review it again.');
    closeDialog();
    edit(() => {
      const restored = { ...duplicate(source), id: uid(), restoredFrom: id, created: stamp() };
      frame().approvals.push(restored);
      frame().approvalId = restored.id;
      delete frame().passed;
      let card = named(restored.cardId);
      if (!card) {
        card = makeCard(restored.snapshot.revision, placement());
        card.id = restored.cardId;
        card.caption = restored.snapshot.caption;
        currentCards().push(card);
        view = null;
      }
      if (!card.revisions.some(r => r.id === restored.revisionId)) card.revisions.push(duplicate(restored.snapshot.revision));
      card.revisionId = restored.revisionId;
      frame().pick = card.id;
      selection = new Set([card.id]);
    }, 'Previous decision restored');
  }

  function handoff() {
    const target = board();
    return {
      format: 'hoard-storyboard-review-v1', ...(target.walkthrough && {demo:true}), board: { id: target.id, title: target.title, recipe: target.recipe, brief: target.brief, parent: target.parent },
      status: earlierBlocker('review',target) ? 'Needs review' : target.frames.review?.reviewStatus || 'Draft', created: stamp(),
      decisions: stageKeys(target).flatMap((stage) => {
        const approval = activeApproval(target.frames[stage]);
        if (!approval) return [];
        const snapshot = duplicate(approval.snapshot);
        snapshot.notes = snapshot.notes.filter((note) => note.private === false);
        return [{ stage, status: stale(approval) ? 'Needs review' : approval.id === 'example-'+stage ? 'Demo approval' : 'Approved', ...approval, snapshot }];
      }),
      reviewEvidence: target.frames.review?.cards.filter((card) => card.kind !== 'note').map((card) => ({ caption: card.caption, revision: activeRevision(card) })) || [],
    };
  }

  function downloadJSON(payload, name) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = name;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function openReview() {
    const reviewed = handoff();
    const entries = reviewed.decisions.map((record) => `<div class="sb-history-item">${preview(record.snapshot.revision)}<div class="sb-history-copy"><strong>${esc(detailsFor(record.stage).label)} · ${esc(record.snapshot.caption)}</strong><span>${esc(record.status)}${record.snapshot.revision.sha256 ? ' · Fingerprinted' : ''}${record.snapshot.revision.referenceOnly ? ' · Fingerprint only' : ''}</span>${record.rationale ? `<span>${esc(record.rationale)}</span>` : ''}</div>${button('stage', 'Open', 'arrow', { value: record.stage })}</div>`).join('');
    modal({ title: 'Review handoff', description: 'The manifest records the storyboard’s decisions and linked evidence.',
      body: `${entries || '<p>Approve a stage to include it in the handoff.</p>'}<p>Review status · ${esc(reviewed.status)}</p>`, footer: `${button('request-changes', 'Request changes')}${button('keep-draft', 'Keep as draft')}${button('download-review', 'Download review JSON', 'download', { css: 'sb-primary' })}` });
  }

  function reviewStatus(status) {
    const review = board().frames.review;
    if (!review) return;
    closeDialog();
    edit(() => { review.reviewStatus = status; }, status === 'Draft' ? 'Handoff kept as draft' : 'Changes requested');
  }

  function openAgentForStage(focusedCard) {
    const lock = gates.blockedBy(board(),activeStage(),stale);
    if (lock) return announce('Approve '+lock.label+' before starting another job.');
    if (frameRunning(frame())) return announce('A job is already running on this gate.');
    if (typeof openAgent !== 'function') { announce('Agent connection is unavailable'); return; }
    openAgent(agentBrief(focusedCard));
  }

  const phases = () => data.boards.flatMap((target) => Object.entries(target.frames).map(([stage, phase]) => ({ target, stage, phase })));
  const phaseOf = (boardId, stage) => data.boards.find((entry) => entry.id === boardId)?.frames[stage];
  const starting = new Map(), adding = new Set();
  let runTimer;

  // Everything approved so far, and the cards linked to it by an arrow. Hoard shares up to eight references.
  function stepInputs(stage, inputs) {
    const target = board();
    const shared = [...inputs];
    const add = (name, revision) => {
      for (const [label, url] of [[name, safeURL(revision?.url) || modelURL(liveRevision(revision))], [`${name} · view`, safeURL(mediaURL(liveRevision(revision)))]]) {
        if (url && shared.length < 8 && !shared.some((input) => input.url === url)) shared.push({ name: label, url });
      }
    };
    const upstream = target.gates ? inputsFor(stage,target) : null;
    if (upstream) for (const item of upstream) add(item.title,item.revision);
    for (const key of stageKeys(target).slice(0, stageKeys(target).indexOf(stage))) {
      if (upstream && !upstream.some(item=>item.boardId===target.id && item.stage===key)) continue;
      const phase = target.frames[key], accepted = upstream ? upstream.find(item=>item.boardId===target.id && item.stage===key).result : activeApproval(phase);
      if (!accepted) continue;
      add(accepted.snapshot.caption, accepted.snapshot.revision);
      for (const { from, to } of phase.links || []) {
        const other = from === accepted.cardId ? to : to === accepted.cardId ? from : null;
        const card = phase.cards.find((entry) => entry.id === other && entry.kind !== 'note');
        if (card) add(card.caption, activeRevision(card));
      }
    }
    return shared;
  }

  // Have the paired agent make the open phase. The run is kept on the phase, so a reload still collects its draft.
  // With a card it revises that draft; without one it makes a new take from the approved work only.
  async function makeStep(stage, { card = null, note = '' } = {}) {
    const target = board();
    const boardId = target.id;
    const { run: previous } = target.frames[stage];
    if (activeStage() !== stage) return;
    if (previous && !previous.error) { announce(`${detailsFor(stage).label} already has a job in progress`); return; }
    const gate = target.gates?.find(g=>g.id===stage);
    const flow = target.flow;
    if (flow && flow.path[0] !== stage) { announce('Stop the current gate run first.'); return; }
    if (flow && !flow.budget) return pauseFlow(target,'Job limit reached. Stop and start another run to change the limit.');
    const reason = (flow?.paired ? waitingFor(stage) : cannotStart(stage)) || missingInput(stage,card);
    if (reason) { if (flow) pauseFlow(target,reason); else announce(reason); return; }
    const brief = agentBrief(card, !card);
    brief.inputs = stepInputs(stage, brief.inputs);
    // Navigation can change the active board and executor settings while the save is pending.
    const prompt = gate && (gates.clipRequest(target, stage) || gates.promptFor(gate));
    const request = stepRequest(stage, {prompt, revise: !!card, note});
    const build = buildWith(stage);
    const options = {commandHandle: flow?.commandHandle, client: flow?.client, paired: flow?.paired, maxReviews: flow?.maxReviews, reviewTokenBudget: flow?.reviewTokenBudget};
    if (flow) flow.budget--;
    const started = stamp();
    const id = crypto.randomUUID().replaceAll('-', '');
    const update = (change) => {
      const run = phaseOf(boardId, stage)?.run;
      if (run?.job !== id) return false;
      Object.assign(run, change);
      return true;
    };
    starting.set(id, 'saving');
    const lighting = (card ? activeRevision(card) : inheritedReference(stage)?.revision)?.lighting;
    target.frames[stage].run = { started, job: id,
      ...(gate && {sourceKey:sourceKey(stage,target), paired:flow?.paired || false,flowId:flow?.id}), ...(lighting && { lighting: duplicate(lighting) }), ...(card && { card: card.id }), ...(note && { note }) };
    enqueueSave();
    render();
    try {
      // The run is saved first, so a board that cannot be saved never starts a paid run.
      await persisted();
      if (!update({})) return;
      starting.set(id, 'launching');
      const job = await runAgent(brief, request, id, build, options);
      // Cancelled while it was starting: stop the job too.
      const agentName = [job.agentName, job.model, job.buildWith === 'python' ? 'Python script' : job.buildWith && 'Blender'].filter(Boolean).join(' · ');
      if (!update({ agentName })) await cancelJob(id);
    } catch (error) {
      // The job may exist even though its answer was lost; then keep waiting for it.
      const found = starting.get(id) === 'launching' && await fetch(`/api/jobs/${id}`, { cache: 'no-store' }).then((response) => response.ok).catch(() => false);
      if (!found) update({ error: error.message || 'Hoard could not start this step.' });
    } finally {
      starting.delete(id);
    }
    enqueueSave();
    render();
    void watchRuns();
  }

  const cancelJob = (id) => fetch(`/api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  async function cancelStep(stage, target = board()) {
    const phase = target.frames[stage];
    if (target.flow) stopFlow(target,'Run cancelled');
    const id = phase.run?.job;
    if (watched && watched.job === id) watched.cancelled = true;
    delete phase.run;
    enqueueSave();
    render();
    if (id && starting.get(id) !== 'saving' && !(await cancelJob(id)).ok) throw new Error('Hoard could not cancel this run.');
    await refreshWatch();
  }

  function startTake(stage, options) {
    closeDialog();
    if (stage !== activeStage()) activate(stage);
    return makeStep(stage, options);
  }

  function savePrompt(stage, values) {
    const gate = board().gates?.find(g=>g.id===stage);
    const prompt = values.get('prompt');
    if (gate && prompt != null && prompt !== gates.promptFor(gate)) edit(() => gates.setPrompt(gate, prompt));
  }

  // The prompt is read and changed here, between the button and the job.
  function openStart(stage, redo = false) {
    if (!board().gates) return startTake(stage);
    if (stage !== activeStage()) activate(stage);
    const { label, verb } = detailsFor(stage);
    const reason = cannotStart(stage) || missingInput(stage);
    if (reason) return announce(reason);
    const action = redo ? 'Redo' : verb;
    modal({ title: `${action} ${inline(label)}`, description: redo ? 'Makes another take from the approved work. This one stays on the board.' : 'The agent uses your selected inputs, notes and arrows.',
      body: runFields(stage),
      footer: submitButton(action),
      onSubmit(values) {
        savePrompt(stage, values);
        return startTake(stage, {note: trim(values.get('note'))});
      } });
  }

  function openRevise(stage) {
    if (stage !== activeStage()) activate(stage);
    const card = pickedCard();
    if (!card) return;
    const action = board().gates ? 'Alternate' : 'Revise';
    modal({ title: `${action} ${inline(detailsFor(stage).label)}`, description: board().gates ? 'Makes a changed version next to this one, from your notes and 3D edits. This one stays as it is.' : 'Starts from this version with your notes and 3D edits. The current version stays in the card’s history.',
      body: runFields(stage, true),
      footer: submitButton(action),
      onSubmit(values) {
        const note = trim(values.get('note'));
        savePrompt(stage, values);
        closeDialog();
        void makeStep(stage, { card, note });
      } });
  }

  async function snapshotDraft(url, lighting) {
    if (!/\.glb$/i.test(url || '')) return;
    try {
      const { modelSnapshot } = await loadLive3d();
      return (await readUpload(new File([await modelSnapshot(url, 1120, 632, lighting)], 'preview.png', { type: 'image/png' }))).url;
    } catch { /* The 3D card still works without a still image. */ }
  }

  async function addStepDraft(boardId, stage, job) {
    if (adding.has(job.id)) return;
    adding.add(job.id);
    try {
      const drafts = [];
      const lighting = phaseOf(boardId, stage)?.run?.lighting;
      for (const result of job.results) drafts.push({ ...result, lighting, preview: await snapshotDraft(result.url, lighting), jobId: job.id, sourceRevision: job.revision, dependencies: job.dependencies });
      const phase = phaseOf(boardId, stage);
      if (phase?.run?.job !== job.id) return;
      const card = phase.cards.find((entry) => entry.id === phase.run.card);
      // A person changed the card meanwhile: their version stays in front and this one joins its history.
      const target = data.boards.find(b=>b.id===boardId);
      const run = phase.run;
      const changed = run.sourceKey && run.sourceKey !== sourceKey(stage,target,job.dependencies);
      const earlier = !!changed || (!target.gates && !!card && activeRevision(card)?.id !== job.route?.revision);
      delete phase.run;
      createCandidates(drafts.map((draft) => ({ ...draft, earlier })), { toBoard: data.boards.find((entry) => entry.id === boardId), toStage: stage, [target.gates ? 'alternativeOf' : 'revisionCardId']: card?.id });
      const added = phase.cards.find((entry) => entry.revisions?.some((revision) => revision.jobId === job.id));
      if (added && !earlier && !phase.pick && (!target.gates || fitsPath(target, stage, added))) { phase.pick = added.id; enqueueSave(); render(); }
      if (run.flowId && target.flow?.id===run.flowId && added) {
        if (target.flow.directed) {
          stopFlow(target, earlier ? 'Inputs changed. Review the earlier result.' : 'Draft ready for review.');
          enqueueSave();
          render();
        } else if (earlier || drafts.length > 1 || phase.pick !== added.id)
          pauseFlow(target,earlier ? 'Inputs changed. Review the earlier result.' : 'Choose one alternative to continue.');
        else if (target.mode==='asset' && !isMesh(activeRevision(added))) pauseFlow(target,'A model is required. Review this result.');
        else if (target.mode!=='asset' && !gates.clipCompatible(detailsFor(stage,target).kind,activeRevision(added).url))
          pauseFlow(target,'Unexpected file type. Review the returned draft.');
        else advance(target);
      }
      if (earlier) announce('The inputs changed. The previous result remains available for review.', true);
      else if (added && board().id === boardId) announce(card ? `Revision ready · ${card.caption}` : `${detailsFor(stage).label} ready · ${added.caption}`, true);
    } finally {
      adding.delete(job.id);
    }
  }

  async function watchRuns() {
    clearTimeout(runTimer);
    const open = () => phases().filter(({ phase: { run } }) => run && !run.error && !starting.has(run.job));
    if (!data || !open().length) return;
    const jobs = await fetch('/api/jobs', { cache: 'no-store' }).then(async (response) => response.ok ? (await response.json()).jobs : null).catch(() => null);
    answering = !!jobs;
    updateUsage(jobs);
    for (const { target, stage, phase } of jobs && !gesture ? open() : []) {
      const job = jobs.find((entry) => entry.id === phase.run.job);
      if (job?.status === 'queued' || job?.status === 'working') {
        live.set(job.id, Object.assign(live.get(job.id) || {}, { progress: job.progress, status: job.status, reviewStatus:job.reviewStatus }));
        if (job.progress?.model) void shootModel(job.id, job.progress.model);
        continue;
      }
      if (live.get(phase.run.job)?.shot?.url) URL.revokeObjectURL(live.get(phase.run.job).shot.url);
      live.delete(phase.run.job);
      if (job?.status === 'ready' && !job.results?.length) {
        phase.run.error = 'The agent finished without a draft. Retry to generate one.';
        enqueueSave();
        render();
      } else if (job?.status === 'ready') {
        live.set(job.id, { status: 'ready' });
        paintRuns();
        try { await addStepDraft(target.id, stage, job); }
        finally { live.delete(job.id); }
      }
      else {
        phase.run.error = job?.message || 'This run was interrupted. Try again.';
        enqueueSave();
        render();
      }
    }
    paintRuns();
    void refreshWatch();
    // unref: as for the Blender poll, the timer must not keep Node alive.
    runTimer = setTimeout(watchRuns, 2000);
    runTimer?.unref?.();
  }

  function agentBrief(focusedCard, fresh = false) {
    const target = board();
    const stage = activeStage();
    const pickCard = pickedCard();
    const selected = fresh ? undefined : focusedCard || selectedCards().find((card) => card.kind !== 'note') || pickCard;
    const revision = activeRevision(selected);
    const related = inheritedReference();
    // Only this lane's shared notes and notes marked global: Main's notes never reach an alternative's job, nor the reverse.
    const lane = selected ? laneOf(frame(), selected) : MAIN;
    const laneName = frame().branches?.length ? (lane === MAIN ? mainName(frame()) : laneLabel(frame(), selected)) : '';
    const shared = laneNotes(frame(), lane, revision?.id).filter((card) => card.private !== true);
    const laneShared = shared.filter((note) => note.global !== true), globalShared = shared.filter((note) => note.global === true);
    const pinned = dependencies();
    const hasArt = rev => rev?.markup?.layers?.length || rev?.markup?.paths?.length;
    const annotated = hasArt(revision) ? revision : hasArt(related?.revision) ? related.revision : null;
    const spatial = annotated && drawable(liveRevision(annotated)) ? {
      url:safeURL(mediaURL(liveRevision(annotated))), markup:duplicate(annotated.markup),
      name:annotated === revision ? selected.caption : related.title,
    } : undefined;
    // A 3D review travels as a written brief plus its annotated view; the model file itself is the original.
    // A new draft starts from the approved one, so the 3D edits made there travel with it.
    const reviewed = revision || related?.revision, reviewedName = selected?.caption || related?.title;
    const review = normalizeSpatial3d(reviewed?.spatial3d);
    const reviewView = review && safeURL(review.view);
    const modelFile = review ? safeURL(reviewed.url) || modelURL(liveRevision(reviewed)) : '';
    const dataName = review ? `${(reviewedName || 'model').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'model'}-spatial-review.json` : '';
    // The complete review travels as a separate JSON attachment; the brief is readable directions only.
    const spatialData = review ? { name: dataName, document: spatial3dData(review, { title: reviewedName, file: modelFile, view: reviewView,
      revision: reviewed.id, card: selected?.id, stage: selected ? stage : related.stage }), files: [modelFile, reviewView].filter(Boolean) } : undefined;
    const brief = review ? spatial3dBrief(review, { title: reviewedName, file: modelFile, view: reviewView, dataFile: dataName }) : '';
    // An approved alternative supplies its own shared notes to later stages.
    // Unrelated stages still contribute only main and global notes.
    const visibleNotes = new Map(stageKeys(target).map((s) => {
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
    const boardSummary = stageKeys(target).filter(s=>!target.flow?.skip.includes(s)).map((s) => {
      const f = target.frames[s];
      if (!f) return '';
      const label = detailsFor(s)?.label || s;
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
      `${detailsFor(l.from.stage)?.label || l.from.stage} ${objectLabel(l.from.stage, l.from.cardId)} -> ${detailsFor(l.to.stage)?.label || l.to.stage} ${objectLabel(l.to.stage, l.to.cardId)}`);
    let context = [target.brief,
      target.gates && `Mode: ${gates.modes[target.mode]} · Gate: ${info().label}`,
      target.gates && inputsFor(stage).map(item=>[item.result?.rationale,item.revision.assessment?.summary,item.revision.notes,item.revision.cues?.map(c=>c.time+' s · '+c.label).join('\n')].filter(Boolean).join('\n')).filter(Boolean).join('\n'),
      related && `Inherited reference: ${related.title}`, selected && `Selected draft: ${selected.caption}`,
      selected && branchOf(frame(), selected) && `Direction: alternative ${laneLabel(frame(), selected)} of this phase (main direction: ${mainName(frame())}). Work on this alternative only.`,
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
      const url = safeURL(entry.url) || modelURL(liveRevision(entry)) || safeURL(mediaURL(liveRevision(entry)));
      if (!inputs.some((input) => input.url === url) && url) inputs.push({ name, url });
    }
    if (spatial && !inputs.some(input => input.url === spatial.url)) inputs.push({name:spatial.name, url:spatial.url});
    if (reviewView && !inputs.some((input) => input.url === reviewView)) inputs.push({ name: `${reviewedName} · 3D review view`, url: reviewView });
    const revisionID = revision?.id || `stage:${target.id}:${stage}`;
    const preferredAtStart = pickedRevision()?.id;
    const sourceAtStart = selected?.id;
    // Where this job came from and where its drafts return, stored with the job (survives renames, collapses, restarts).
    const route = { lane, laneName, card: selected?.id || '', cardName: selected?.caption || '', revision: revision?.id || '',
      notes: laneShared.map((note) => note.id), globalNotes: globalShared.map((note) => note.id) };
    const gate = target.gates?.find(g=>g.id===stage);
    return { stage: activeStage(), board: target.id, request: gate && gates.promptFor(gate) + (selected ? '\n\nChange this: ' : ''), context, inputs, spatial, spatialData, revision: revisionID, dependencies: pinned, route,
      async onResult(result) {
        const current = data.boards.find((entry) => entry.id === target.id);
        if (!current) throw new Error('This board is no longer open. The draft stays in the job.');
        const active = current.frames[stage];
        const back = result.route || (result.jobId ? {} : route);
        const toLane = await resultLane(active, back);
        // A routed job is judged against its own source card and revision, not the card the drawer was opened from.
        let earlier;
        if (back.card) {
          const source = active.cards.find((card) => card.id === back.card);
          earlier = !!result.earlier || !source || activeRevision(source)?.id !== back.revision || current.stage !== stage;
        } else {
          const currentRevision = activeRevision(active.cards.find((card) => card.id === active.pick));
          const sourceChanged = sourceAtStart && activeRevision(active.cards.find(card => card.id === sourceAtStart))?.id !== revisionID;
          earlier = !!result.earlier || !!sourceChanged || current.stage !== stage || (!current.gates && currentRevision?.id !== preferredAtStart);
        }
        createCandidates([{ ...result, earlier, sourceRevision: result.revision || revisionID, dependencies: result.dependencies ?? pinned }], { toBoard: current, toStage: stage, lane: toLane });
        const branch = toLane !== MAIN && branchById(active, toLane);
        const label = toLane === MAIN ? mainName(active) : branch ? `${branch.letter} · ${branch.name}` : '';
        if (back.card && back.lane && toLane !== back.lane) announce(`Draft added to ${label}, where ${back.cardName || 'its source card'} is now`, true);
        else if (branch?.collapsed) announce(`Draft added to ${branch.letter} · ${branch.name}, which is collapsed`, true);
      },
    };
  }

  // The lane a job's draft returns to. A job without a lane (older jobs, phases without alternatives) goes to Main.
  // If its lane was discarded, the person chooses where it goes; the job keeps the draft until then.
  // A job that names its source card follows that card: after Replace in Main or Make main the draft goes to the lane
  // the card is in now. If the card is gone, the person chooses, and the draft stays in the job until then (19-A, 21-C).
  function resultLane(phase, route = {}) {
    if (route.card) {
      const source = (phase.cards || []).find((card) => card.id === route.card && card.kind !== 'note');
      if (source) return Promise.resolve(laneOf(phase, source));
      return chooseLane(phase, `It was made from ${route.cardName || 'a card'}, which is no longer on this phase. The pick and approvals stay as they are.`);
    }
    const lane = route.lane || MAIN;
    if (lane === MAIN || branchById(phase, lane)) return Promise.resolve(lane);
    return chooseLane(phase, `It was made for ${route.laneName || 'an alternative'}, which is no longer on this phase. The pick and approvals stay as they are.`);
  }

  function chooseLane(phase, description) {
    const lanes = [[MAIN, mainName(phase)], ...(phase.branches || []).map((branch) => [branch.id, `${branch.letter} · ${branch.name}`])];
    return new Promise((resolve, reject) => {
      modal({ title: 'Choose where this draft goes', description,
        body: `<label>Add to<select name="lane" autofocus required><option value="">Choose a direction…</option>${lanes.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join('')}</select></label>`,
        footer: submitButton('Add draft'),
        onSubmit(values) {
          const chosen = values.get('lane');
          if (!lanes.some(([id]) => id === chosen)) throw new Error('Choose a direction.');
          resolve(chosen);
          closeDialog();
        } });
      dialog.addEventListener('close', () => reject(new Error('No direction chosen. The draft stays in the job.')), { once: true });
    });
  }

  function conflictDialog() {
    modal({ title: 'Board changed in another tab', body: '<p>Save a copy of your local edits before opening the latest saved workspace.</p>', footer: `${button('save-local', 'Download local edits', 'download')}${button('load-remote', 'Open latest saved boards', 'arrow', { css: 'sb-primary' })}` });
  }

  function verifySource(card) {
    if (!card) return;
    const revision = activeRevision(card);
    if (!revision?.asset) return;
    snapshotAsset(revision, true).then((snapshot) => {
      verifiedHashes.set(revision.asset.uid, snapshot.sha256);
      const approval = activeApproval(frame());
      const match = revision.sha256 || (approval?.revisionId === revision.id ? approval.snapshot.revision.sha256 : undefined);
      announce(match && match !== snapshot.sha256 ? 'Source changed. Add the current source as a new revision.' : match ? 'Source matches the recorded fingerprint.' : 'Source fingerprint verified.');
      render();
      openCard(card);
    }).catch(failDialog);
  }

  function duplicateBranch() {
    const source = board();
    modal({ title:'Duplicate branch', description:'Copy every phase, approval and child storyboard. The original stays available. No agent jobs will run.',
      body:`<label>Branch name<input name="title" maxlength="100" required autofocus value="${esc(source.title.slice(0,84))} · Alternative"></label>`,
      footer:submitButton('Duplicate branch'),
      onSubmit(values) {
        const name = trim(values.get('title'));
        if (!name) throw new Error('Name the alternative.');
        const fork = forkBranch(data, source.id, name);
        closeDialog();
        edit(() => {
          data.boards.push(...fork.boards);
          data.activeBoard = fork.rootId;
          overview = false;
          selection = new Set();
          focusBoard();
        }, 'Independent branch created');
      } });
  }

  function inspectApproval(value) {
    const [stage, id] = value.split(':');
    const entry = board().frames[stage]?.approvals.find(item => item.id === id);
    if (!entry?.snapshot) return announce('This older decision has no snapshot.');
    const checks = Object.entries(entry.checks || {}).map(([label, passed]) =>
      `<p>${passed ? '✓' : '–'} ${esc(label)}</p>`).join('');
    modal({title:entry.snapshot.caption, description:`${detailsFor(stage).label} · ${dateLabel(entry.created)}${stale(entry) ? ' · Needs review' : ''}`,
      body:`${preview(entry.snapshot.revision,{height:280, controls:true})}${checks}<p>${esc(entry.rationale)}</p>`,
      footer:button('stage','Open stage','arrow',{value:stage,css:'sb-primary'}) });
  }

  function toggleFold(stage) {
    const target = board().frames[stage];
    if (!activeApproval(target)) return;
    if (target.collapsed) { activate(stage); return; }
    const available = stageKeys(board()).filter(k => !locked(k) && !board().frames[k].collapsed);
    if (available.length < 2) return announce('Keep one stage open. Use History to see every decision.');
    saveViewport();
    target.collapsed = true;
    foldAnimation = true;
    const active = activeStage() === stage;
    if (active) {
      const index = available.indexOf(stage);
      focusPhase(available[index + 1] || available[index - 1]);
    }
    enqueueSave();
    render(active && phaseLayout.get(stage).top * view.z + view.y < -50);
  }

  function focusCard(card) {
    const source = activeRevision(card);
    const image = liveRevision(source);
    if (!drawable(image)) return openCard(card);
    const owner = board(), stage = activeStage();
    closeDialog();
    function save(markup) {
      if (owner !== board() || stage !== activeStage() || activeRevision(card) !== source) {
        throw new Error('The active draft changed. Reopen this card before saving.');
      }
      if (!markup || JSON.stringify(markup) === JSON.stringify(source.markup)) return;
      if (!markup.layers.length && !source.markup) return;
      const revision = {...personRevision(source), markup:duplicate(markup)};
      edit(() => {
        card.revisions.push(revision);
        card.revisionId = revision.id;
        selection = new Set([card.id]);
      }, 'Focus edits saved as a new draft');
    }
    openFocus({root, url:safeURL(mediaURL(image)), title:card.caption, strokes:duplicate(source.markup),
      onSave:save, onDetails:() => openCard(card),
      onAsk(markup) {
        save(markup);
        selection = new Set([card.id]);
        openAgentForStage(card);
      }});
  }

  // 3D Focus: inspect one model. Saved cameras belong to the board, in Blender's Z-up metres.
  // Every label says which revision it shows and whether that exact revision is approved, so a newer draft of an
  // approved card is never shown as approved. Each entry carries its revision's proposal (spatial3d).
  function approvalOf(owner, stage, card, revision) {
    const phase = owner.frames[stage];
    const record = activeApproval(phase);
    if (record?.cardId === card.id && record.revisionId === revision?.id) return 'approved';
    return record?.cardId === card.id ? 'draft · approved is v' + (card.revisions.findIndex((r) => r.id === record.revisionId) + 1) : 'draft';
  }
  // The approved revision of a card: on the card, else the frozen copy kept with the approval, else null.
  function approvedOf(card, approval) {
    if (!approval || approval.cardId !== card.id) return null;
    return card.revisions.find((r) => r.id === approval.revisionId) ||
      (approval.snapshot?.revision?.id === approval.revisionId ? { ...approval.snapshot.revision, snapshot: true, approvalId: approval.id } : null);
  }
  function revisionLabel(owner, stage, card, revision) {
    if (revision?.snapshot) return revision.approvalId && revision.approvalId === owner.frames[stage]?.approvalId ? 'approved (kept snapshot)' : 'approved earlier (kept snapshot)';
    const version = card.revisions.indexOf(revision) + 1;
    const state = approvalOf(owner, stage, card, revision);
    return `v${version} ${state === 'approved' ? 'approved' : state}`;
  }
  // Something 3D Focus can compare with: a model or an image of one revision.
  function focusEntry(owner, key, item, revision, group, text) {
    // An older revision is shown with its own file, never the linked source as it is today (20-A).
    const live = revision === activeRevision(item) ? liveRevision(revision) : historicalRevision(item, revision, revision.approvalId, owner.frames[key]);
    if (live?.unverified) return null;
    const model = modelURL(live);
    const image = !model && drawable(live) ? safeURL(mediaURL(live)) : '';
    if (!model && !image) return null;
    return { id: `${key}:${item.id}:${revision.id}`, kind: model ? 'model' : 'image', url: model || image, label: text, group,
      ref: { stage: key, cardId: item.id, revisionId: revision.id }, approved: approvalOf(owner, key, item, revision) === 'approved',
      ...(model && revision.lighting && { lighting: duplicate(revision.lighting) }),
      ...(model && revision.spatial3d && { spatial: duplicate(revision.spatial3d) }) };
  }
  const laneText = (phase, card) => phase?.branches?.length ? ` (${laneLabel(phase, card)})` : '';
  // A without editing: a revision other than the active draft is only looked at and compared.
  function readOnlyFocus(readOnly, options) {
    if (!readOnly) return options;
    const { onSave, onAsk, ...rest } = options;
    return rest;
  }
  function focusTargets(owner, stage, card, shownRevision = activeRevision(card)) {
    const others = [], phases = [];
    const stages = stageKeys(owner);
    const label = (key) => detailsFor(key,owner)?.label || key;
    const entry = (key, item, revision, group, text) => focusEntry(owner, key, item, revision, group, text);
    // The same object in the other lanes of this phase comes first (1.19.3): one pick for A/B between lanes.
    const related = new Set(relatedCards(owner.frames[stage], card));
    for (const item of related) {
      const revision = activeRevision(item);
      const found = revision && entry(stage, item, revision, 'Other lanes', `${laneLabel(owner.frames[stage], item)} · ${item.caption || 'Untitled'} · ${revisionLabel(owner, stage, item, revision)}`);
      if (found) others.push(found);
    }
    card.revisions.forEach((revision) => {
      if (revision === shownRevision) return;
      const found = entry(stage, card, revision, 'This card', `${revisionLabel(owner, stage, card, revision)} · ${revision.title || card.caption}`);
      if (found) others.push(found);
    });
    for (const key of stages) {
      const phase = owner.frames[key];
      if (!phase) continue;
      const approved = activeApproval(phase);
      for (const item of phase.cards) {
        if (item.kind === 'note' || item === card) continue;
        const shown = key === stage && related.has(item) ? [] : [activeRevision(item)];
        // An approved card whose newer draft is active offers its approved revision too.
        const approvedRevision = approvedOf(item, approved);
        if (approvedRevision && approvedRevision !== activeRevision(item)) shown.push(approvedRevision);
        for (const revision of shown) {
          if (!revision) continue;
          const lane = phase.branches?.length ? ` (${laneLabel(phase, item)})` : '';
          const found = entry(key, item, revision, label(key), `${label(key)} · ${item.caption || 'Untitled'}${lane} · ${revisionLabel(owner, key, item, revision)}`);
          if (found) others.push(found);
        }
        if (approved?.cardId === item.id && !approvedRevision) others.push({ id: `${key}:${item.id}:missing`, kind: 'missing', url: '', group: label(key),
          label: `${label(key)} · ${item.caption || 'Untitled'} · Approved revision unavailable` });
      }
      // One card per phase for the camera sheet: this card, else the approved one, else the chosen one, else the first visual.
      const pick = phase.cards.includes(card) ? card : phase.cards.find((item) => item.id === approved?.cardId) ||
        phase.cards.find((item) => item.id === phase.pick) || phase.cards.find((item) => item.kind !== 'note' && entry(key, item, activeRevision(item) || {}, '', ''));
      // An approved card shows its approved revision, never a newer draft in its place.
      const approvedPick = pick && pick !== card && approved?.cardId === pick.id;
      // This card shows the revision open in Focus, not its active draft (20-C).
      const revision = !pick ? null : pick === card ? shownRevision : approvedPick ? approvedOf(pick, approved) : activeRevision(pick);
      const found = pick && revision ? entry(key, pick, revision, '', '') : null;
      const state = pick && revision ? approvalOf(owner, key, pick, revision) : '';
      phases.push({ stage: key, label: label(key), caption: pick?.caption || '', kind: found?.kind || 'empty', url: found?.url || '', self: pick === card,
        ...(found?.spatial && { spatial: found.spatial }),
        note: !pick ? '' : !revision ? 'Approved revision unavailable' : `${pick === card ? 'This card · ' : ''}${revisionLabel(owner, key, pick, revision)}${state !== 'approved' && phase.pick === pick.id && pick !== card ? ' · chosen' : ''}` });
    }
    return { others, phases };
  }

  // A is the active draft, or another revision from the timeline (read-only: reviews save from the active draft).
  // compareWith ({ card, revision }) opens Compare with that revision as B.
  async function openFocus3d(card, { revision: chosen, compareWith } = {}) {
    if (!card) return;
    const revision = chosen || activeRevision(card);
    const readOnly = revision !== activeRevision(card);
    let source = revision;
    const media = readOnly ? historicalRevision(card, revision, revision.approvalId) : liveRevision(revision);
    if (media?.unverified) { announce('Only the fingerprint of this version is kept; its model has changed since.'); return; }
    const url = modelURL(media);
    if (!url) { focusCard(card); return; }
    const owner = board(), stage = activeStage();
    closeDialog();
    selection = new Set([card.id]);
    render();
    let module;
    try { module = await loadFocus3d(); } catch { announce('3D Focus could not start.'); return; }
    const { others, phases } = focusTargets(owner, stage, card, revision);
    let compareId = '';
    if (compareWith) {
      const ref = `${stage}:${compareWith.card.id}:${compareWith.revision.id}`;
      const found = others.find((entry) => entry.id === ref) ||
        focusEntry(owner, stage, compareWith.card, compareWith.revision, 'Timeline', `${compareWith.card === card ? 'This card' : compareWith.card.caption || 'Untitled'}${laneText(owner.frames[stage], compareWith.card)} · ${revisionLabel(owner, stage, compareWith.card, compareWith.revision)}`);
      if (found && !others.includes(found)) others.unshift(found);
      compareId = found?.id || '';
    }
    const lane = laneText(owner.frames[stage], card);
    // Canvas 1.25: cameras the Unreal editor script sent; 3D Focus offers them, and only Add puts one on the board.
    const unrealCameras = await fetch('/api/unreal-data/cameras', { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : { levels: [] }).then((result) => result.levels || []).catch(() => []);
    let unconfirmed = null;  // a saved review revision the server has not accepted yet
    try {
      module.openFocus3d(readOnlyFocus(readOnly, {
        root, url, title: card.caption, compareWith: compareId,
        initialTool: ({skinning:'bones',gameplay:'measure',lighting:'lighting',collision:'section'})[detailsFor(stage,owner).kind] || 'select',
        subtitle: `${detailsFor(stage)?.label || stage}${lane} · ${revisionLabel(owner, stage, card, revision)}${readOnly ? ' · read only' : ''}`,
        cameras: duplicate(owner.cameras || []), others, phases, unrealCameras, captures: capturesByCamera(owner),
        // A capture is an image: it goes to the In-engine QA (game) phase (to the card already holding captures from this camera,
        // or a new one), not onto this 3D card. Hoard still checks this card's asset in the level.
        async onCapture({ camera }) {
          if (board() !== owner) throw new Error('This board is no longer open.');
          // In game when that phase is open on the board; otherwise a new card beside this one.
          const integration = owner.gates?.find(g=>['integration','vfx_integration','anim_integration'].includes(g.kind));
          const target = integration?.id || (owner.frames.game && !locked('game', owner) ? 'game' : stage);
          const existing = target === 'game' ? owner.frames.game.cards.find((entry) => entry.kind !== 'note' && activeRevision(entry)?.unreal?.camera === camera.id) : null;
          const live = owner.frames[stage]?.cards.includes(card);
          const result = await requestCapture({ stage: target, card: existing?.id || '', cameras: [camera.id],
            resolution: [1920, 1080], source: live ? { stage, card: card.id } : null });
          const where = `${existing?.caption || 'a new card'} in ${detailsFor(target).label}`;
          return result.paired ? `${result.message} It comes back to ${where} as a draft.` : `${result.message} Pair the Unreal editor script in Connections first.`;
        },
        onCameras(list) {
          if (!data.boards.includes(owner)) throw new Error('This board is no longer open. Cameras were not saved.');
          edit(() => { owner.cameras = duplicate(list); });
          return persisted();
        },
        lighting: duplicate(revision.lighting || null),
        spatial: duplicate(revision.spatial3d || null),
        // Each save starts from the GLB opened in Focus, including after Undo or a failed save.
        async onSave({ spatial, camera, image, changes, lighting = revision.lighting || null }) {
          const unchanged = () => data.boards.includes(owner) && owner.frames[stage]?.cards.includes(card) && activeRevision(card) === source;
          if (!unchanged()) throw new Error('The active draft changed. Reopen this card before saving.');
          const name = `${(card.caption || 'model').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'model'}-review.png`;
          let edited;
          if (changes) {
            let draft = url;
            if (!draft.startsWith('/drafts/')) {
              const model = await fetch(url);
              if (!model.ok) throw new Error('The model could not be copied into drafts.');
              draft = (await readUpload(new File([await model.blob()], 'original.glb'))).url;
            }
            const response = await fetch('/api/model-edit', { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: draft, changes }) });
            edited = await response.json();
            if (!response.ok) throw new Error(edited.error || 'Could not save the edited model.');
          }
          const relit = JSON.stringify(lighting) !== JSON.stringify(revision.lighting || null);
          const still = edited || relit ? await snapshotDraft(edited?.url || url, lighting) : revision.preview;
          const view = image ? safeURL((await readUpload(new File([image], name, { type: 'image/png' }))).url) : '';
          if (!unchanged()) throw new Error('The active draft changed while saving. Reopen this card.');
          const next = personRevision(revision);
          next.parent = source.id;
          if (edited) {
            for (const key of ['asset', 'previews', 'markup', 'blender', 'unreal']) delete next[key];
            delete next.review;
            Object.assign(next, { url: edited.url, sha256: edited.sha256, modelStats:edited.modelStats });
          }
          if (edited || relit) next.preview = still;
          if (lighting) next.lighting = duplicate(lighting); else delete next.lighting;
          delete next.assessment;
          delete next.spatial3d;
          const review = spatial && normalizeSpatial3d({ ...spatial, camera, ...(view && { view }) });
          if (review) next.spatial3d = review;
          next.notes = edited ? 'Edited model parts' : relit ? 'Updated lighting' : review ? `3D review · ${spatial3dSummary(review)}` : '3D review cleared';
          // A retry after a failed server save stores the revision already on the board instead of adding another.
          const same = (a, b) => JSON.stringify({ ...a, camera: null, view: null }) === JSON.stringify({ ...b, camera: null, view: null });
          if (!(unconfirmed === source && next.url === source.url && JSON.stringify(source.lighting || null) === JSON.stringify(lighting) && same(source.spatial3d || null, review || null))) {
            edit(() => {
              card.revisions.push(next);
              card.revisionId = next.id;
              selection = new Set([card.id]);
            });
            source = unconfirmed = next;
          }
          // Success is reported only for the revision the server accepted.
          await persisted();
          unconfirmed = null;
          announce('3D review saved as a new draft', true);
          return { revision: source.id };
        },
        onAsk() {
          if (board() !== owner || activeStage() !== stage) return;
          selection = new Set([card.id]);
          openAgentForStage(card);
        },
        onDetails: () => openCard(card),
        onClose() {
          if (board() !== owner || activeStage() !== stage) return;
          render();
          section()?.querySelector(`[data-sb-card="${CSS.escape(card.id)}"]`)?.focus({ preventScroll: true });
        },
      }));
    } catch (error) {
      announce(error?.message || '3D Focus could not start.');
    }
  }

  // Object and phase alternatives (Canvas 1.19).
  function alternativeSources() {
    const ids = new Set(selection);
    for (const card of currentCards()) if (card.kind === 'note' && ids.has(card.pin?.cardId)) ids.add(card.id);
    return currentCards().filter(card => ids.has(card.id));
  }

  function openAlternative() {
    if (listMode || activeStage() === 'review') return;
    const chosen = alternativeSources();
    const layout = !chosen.length;
    const sources = layout ? laneCards(frame(), MAIN) : chosen;
    if (!sources.some(card => card.kind !== 'note')) { announce(layout ? 'Add a draft before branching this phase' : 'Select a draft or frame to branch'); return; }
    const ids = sources.map(card => card.id);
    const drafts = sources.filter(card => card.kind !== 'note');
    const letter = nextLetter(frame());
    const what = layout ? `the ${mainName(frame()).toLowerCase() === 'main' ? 'main' : mainName(frame())} layout` : drafts.length === 1 ? drafts[0].caption : `${drafts.length} drafts`;
    modal({title: layout ? 'Alternative layout' : 'Duplicate or branch',
      description: `An alternative of ${what} keeps the same asset and opens lane ${letter} beside the main direction. Edit it independently and make it the main direction later. A duplicate is a separate new asset.`,
      body: `<label>Alternative name<input name="name" maxlength="60" autofocus placeholder="Alternative ${esc(letter)}"></label><p class="sb-progress-reason">Leave empty to call it Alternative ${esc(letter)}. Approvals and the current pick stay as they are.</p>`,
      // Create alternative comes first so Enter creates the tracked branch; Duplicate is drawn to its left.
      footer: `<button type="submit" class="sb-btn sb-primary" value="alternative">Create alternative</button>${layout ? '' : '<button type="submit" class="sb-btn" value="duplicate" style="order:-1">Duplicate</button>'}`,
      onSubmit(values, form, submit) {
        closeDialog();
        if (submit?.getAttribute?.('value') === 'duplicate') {
          let copies = [];
          edit(() => { copies = duplicateCards(frame(), ids, { stamp: stamp(), makeId: uid }); selection = new Set(copies.map(card => card.id)); },
            `${copies.length === 1 ? 'Card' : 'Cards'} duplicated as a new asset`);
          if (copies[0]) showAddedCard(copies[0]);
          return;
        }
        let made;
        edit(() => { made = createAlternative(frame(), ids, { name: trim(values.get('name')), stamp: stamp(), makeId: uid }); selection = new Set(made.copies.map(card => card.id)); },
          '');
        if (!made) return;
        announce(`Alternative ${made.branch.letter} · ${made.branch.name} created`, true);
        const first = made.copies.find(card => card.kind !== 'note') || made.copies[0];
        if (first) showAddedCard(first);
      }});
  }

  function toggleLane(id, collapsed) {
    if (!branchById(frame(), id)) return;
    edit(() => {
      setCollapsed(frame(), id, collapsed);
      if (collapsed) for (const card of laneCards(frame(), id)) selection.delete(card.id);
      else selection = new Set(laneCards(frame(), id).map(card => card.id));
    });
  }

  // Make main moves the whole lane (1.19.5). The dialog lists the cards on both sides first; single objects use
  // Replace in Main. A draft whose inputs changed needs an explicit review tick: promotion is not approval (21-E).
  function makeMain(id) {
    const branch = branchById(frame(), id);
    if (!branch) return;
    const list = (cards) => cards.filter((card) => card.kind !== 'note').map((card) => esc(card.caption || 'Untitled')).join(', ') || 'No drafts';
    const main = laneCards(frame(), MAIN);
    const changed = mergeImpact(impactContext(), laneCards(frame(), id)).filter((entry) => entry.inputsChanged);
    const review = changed.length ? `<div class="sb-warning" data-sb-stale-inputs><p>The inputs of ${esc(changed.map((entry) => entry.caption).join(', '))} changed since ${changed.length === 1 ? 'it was' : 'they were'} made.</p></div><label class="sb-check"><input type="checkbox" name="reviewed" value="yes"><span>I reviewed ${changed.length === 1 ? 'this draft' : 'these drafts'}. Making main does not approve anything.</span></label>` : '';
    modal({ title: `Make ${branch.letter} · ${branch.name} the main direction?`, id: 'make-main',
      description: 'Whole lanes swap. Cards keep their positions, revisions and approvals.',
      body: `<dl class="sb-details-list" data-sb-make-main><dt>Becomes main</dt><dd>${list(laneCards(frame(), id))}</dd><dt>${main.length ? `Moves to alternative ${esc(branch.letter)}` : 'Main direction'}</dt><dd>${main.length ? list(main) : 'Empty'}</dd></dl>${review}<p>To swap in one object only, select it and use Replace in Main.</p>`,
      footer: submitButton('Make main'),
      onSubmit(values) {
        if (!branchById(frame(), id)) throw new Error('This alternative no longer exists.');
        if (changed.length && values.get('reviewed') !== 'yes') throw new Error('Tick that you reviewed the drafts whose inputs changed.');
        closeDialog();
        edit(() => { promoteBranch(frame(), id, { stamp: stamp() }); }, `${branch.letter} · ${branch.name} is now the main direction. Approvals are unchanged`);
      } });
  }

  // What depends on cards of this phase: shared by Replace in Main, card removal and lane discard.
  function impactContext(extra = {}) {
    const target = board();
    return { board: target, boards: data.boards, stage: activeStage(), stages: stageKeys(target),
      labels: labelsFor(target),
      // An agent draft made from earlier approvals that have since changed needs review before it reaches Main.
      inputsChanged: (card) => { const pins = activeRevision(card)?.dependencies; return Array.isArray(pins) && pins.length > 0 && stale({ dependencies: pins, snapshot: { revision: null } }); },
      ...extra };
  }

  // Running jobs and locks come from the server. Job status that cannot be read is unknown and blocks until a retry;
  // the server also refuses a merge saved while a job works on one of its cards (21-B).
  async function liveImpact(cards) {
    const target = board(), stage = activeStage();
    let jobsUnknown = false;
    const jobs = await fetch('/api/jobs', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((body) => Array.isArray(body?.jobs) ? body.jobs : Promise.reject(new Error())).catch(() => { jobsUnknown = true; return []; });
    const locks = new Set();
    await Promise.all(cards.map((card) => fetch(`/api/assets?board=${encodeURIComponent(target.id)}&stage=${encodeURIComponent(stage)}&card=${encodeURIComponent(card.id)}`, { cache: 'no-store' })
      .then((r) => r.ok ? r.json() : {}).then((asset) => { if (asset?.locked === true) locks.add(card.id); }).catch(() => {})));
    return { jobs, jobsUnknown, locked: (id) => locks.has(id) };
  }

  // Replace in Main (1.21): chosen alternative cards swap places with the same objects in Main. Replaced cards move to the
  // alternative, approvals stay with their cards, and the pick moves only when the person leaves the box ticked.
  // Where the target is missing, ambiguous or claimed twice, the person chooses it (21-A). Everything is checked again at
  // confirmation (21-B), and success is announced only once the server has saved the merge (21-F).
  async function openReplace(ids, into) {
    // The target lane: as asked, else Main, else (from Main) the first alternative.
    const fromLane = (() => { const first = frame().cards.find((card) => ids.includes(card.id) && card.kind !== 'note'); return first ? laneOf(frame(), first) : MAIN; })();
    const into0 = into || (fromLane !== MAIN ? MAIN : frame().branches?.[0]?.id || MAIN);
    let plan;
    try { plan = replacePlan(frame(), ids, into0); } catch (error) { announce(error.message); return; }
    const target = board(), stage = activeStage();
    const involved = (p) => [...new Map(p.pairs.flatMap((pair) => [pair.incoming, ...(pair.outgoing ? [pair.outgoing] : []), ...(pair.status === 'choose' ? pair.candidates : [])]).map((card) => [card.id, card])).values()];
    const stateKey = (p) => planKey(target.id, stage, frame(), involved(p).map((card) => ({ incoming: card })));
    const openedKey = stateKey(plan);
    const live = await liveImpact(involved(plan));
    if (board() !== target || activeStage() !== stage || stateKey(plan) !== openedKey) return;
    // Alternatives branched from a card matter when it is removed, not when it swaps lanes.
    const impact = mergeImpact(impactContext(live), involved(plan)).map((entry) => ({ ...entry, descendants: [] }));
    const by = new Map(impact.map((entry) => [entry.card.id, entry]));
    const fixed = plan.pairs.filter((pair) => pair.status !== 'choose').map(({ incoming, outgoing }) => ({ incoming, outgoing }));
    const blockers = mergeBlockers([...fixed, ...plan.pairs.filter((pair) => pair.status === 'choose').map(({ incoming }) => ({ incoming, outgoing: null }))], impact, laneName(frame(), plan.target));
    const lane = laneName(frame(), plan.lane) || 'the alternative';
    const v = (card) => `v${Math.max(1, versionOf(card, card.revisionId))}`;
    const main = laneName(frame(), plan.target);
    const isTarget = (card) => laneOf(frame(), card) === plan.target;
    // Other lanes this selection could go into: a picker at the top of the dialog.
    const lanes = [MAIN, ...(frame().branches || []).map((branch) => branch.id)].filter((id) => id !== plan.lane);
    const picker = lanes.length > 1 ? `<label>Bring into<select data-sb-replace-lane data-ids="${esc(ids.join(','))}">${lanes.map((id) => `<option value="${esc(id)}"${id === plan.target ? ' selected' : ''}>${esc(laneName(frame(), id))}</option>`).join('')}</select></label>` : '';
    const rows = plan.pairs.map((pair) => {
      const { incoming, outgoing, status } = pair;
      if (status === 'replace') return `<dt>${esc(incoming.caption || 'Untitled')} ${v(incoming)}</dt><dd>replaces ${esc(main)}'s ${esc(outgoing.caption || 'Untitled')} ${v(outgoing)}, which moves to ${esc(lane)}</dd>`;
      if (status === 'new') return `<dt>${esc(incoming.caption || 'Untitled')} ${v(incoming)}</dt><dd>was made in ${esc(lane)} and is added to ${esc(main)}</dd>`;
      const options = pair.candidates.map((card) => `<option value="${esc(card.id)}">Replace ${esc(main)}'s ${esc(card.caption || 'Untitled')} ${v(card)}</option>`).join('');
      return `<dt>${esc(incoming.caption || 'Untitled')} ${v(incoming)}</dt><dd><span class="sb-progress-reason">${esc(pair.reason)}.</span><label>What should it do?<select name="target:${esc(incoming.id)}" required data-sb-replace-target><option value="">Choose…</option>${options}<option value="${NEW}">Add to ${esc(main)} as a separate object</option><option value="${SKIP}">Leave it out</option></select></label></dd>`;
    }).join('');
    const describe = (entry, side) => `<li>${side} <b>${esc(entry.caption)}</b> ${esc(impactWords(entry).join(', '))}.${entry.approved || entry.earlierApprovals ? ` Approvals stay with this card${isTarget(entry.card) ? ` in ${esc(lane)}` : ''}.` : ''}${entry.pins.length && isTarget(entry.card) ? ` ${esc(entry.downstream.join(', '))} stay${entry.downstream.length === 1 ? 's' : ''} valid until you approve this phase again.` : ''}</li>`;
    const notes = involved(plan).map((card) => by.get(card.id)).filter((entry) => entry && holdsSomething(entry))
      .map((entry) => describe(entry, isTarget(entry.card) ? `${main}'s` : `${lane}'s`)).join('');
    const pickable = involved(plan).find((card) => isTarget(card) && frame().pick === card.id);
    const prefer = pickable ? `<label class="sb-check"><input type="checkbox" name="prefer" value="yes" checked><span>If ${esc(pickable.caption || 'Untitled')} is replaced, make the card from ${esc(lane)} the preferred draft. Approve again to move the approval.</span></label>` : '';
    const count = plan.pairs.length;
    modal({ title: `Replace in ${main}`, id: 'replace-main',
      description: `From ${lane}. Cards keep their revisions and approvals; nothing is deleted.`,
      body: `${picker}<dl class="sb-details-list" data-sb-replace>${rows}</dl>${notes ? `<ul class="sb-impact" data-sb-impact>${notes}</ul>` : ''}${blockers.length ? `<div class="sb-warning" data-sb-blockers>${blockers.map((reason) => `<p>${esc(reason)}</p>`).join('')}</div>` : prefer}<p>Undo reverses the whole merge.</p>`,
      footer: blockers.length ? button('replace-recheck', 'Check again', 'history', { value: `${plan.target}|${ids.join(',')}` }) : submitButton(count === 1 ? 'Replace' : `Replace ${count} cards`),
      async onSubmit(values, form) {
        const choices = Object.fromEntries(plan.pairs.filter((pair) => pair.status === 'choose').map((pair) => [pair.incoming.id, values.get(`target:${pair.incoming.id}`) || '']));
        const fresh = replacePlan(frame(), ids, plan.target);
        if (board() !== target || activeStage() !== stage || stateKey(fresh) !== openedKey) {
          closeDialog();
          announce('The board changed. Review the merge again');
          return openReplace(ids, plan.target);
        }
        const pairs = resolvePlan(frame(), fresh, choices);
        const recheck = await liveImpact(pairs.flatMap((pair) => [pair.incoming, pair.outgoing].filter(Boolean)));
        if (dialogID !== 'replace-main' || dialog.querySelector('form') !== form) return;
        if (board() !== target || activeStage() !== stage || stateKey(replacePlan(frame(), ids, plan.target)) !== openedKey) throw new Error('The board changed. Close this and replace again.');
        const late = mergeBlockers(pairs, mergeImpact(impactContext(recheck), pairs.flatMap((pair) => [pair.incoming, pair.outgoing].filter(Boolean))), laneName(frame(), plan.target));
        if (late.length) throw new Error(late.join(' '));
        // A pending merge must never be in autosave, session recovery or undo.
        // Keep the modal open while the private copy is in flight.
        form.inert = true;
        let sending = false;
        try {
          await persisted();
          if (dialog.querySelector('form') !== form || board() !== target || activeStage() !== stage ||
              stateKey(replacePlan(frame(), ids, plan.target)) !== openedKey) {
            throw new Error('The board changed. Review the merge again.');
          }
          const snapshot = duplicate(data);
          const phase = snapshot.boards.find(b => b.id === target.id).frames[stage];
          const options = { prefer: values.get('prefer') === 'yes', stamp: stamp(), id: uid() };
          const staged = replacePlan(phase, ids, plan.target);
          applyReplace(phase, staged, resolvePlan(phase, staged, choices), options);
          saving = sending = true;
          updateSave();
          announce('Saving the merge…');
          serverRevision = await postBoards(snapshot);
          committed = snapshot;
          saveError = null;
          // Publish only the merge. Keep viewport changes and unrelated edits made while waiting.
          closeDialog();
          let result;
          edit(() => {
            result = applyReplace(target.frames[stage], fresh, pairs, options);
            selection = new Set(pairs.map((pair) => pair.incoming.id));
          });
          if (!unsaved()) rememberLocal(true);
          announce(`${pairs.length === 1 ? `${pairs[0].incoming.caption} is` : `${pairs.length} cards are`} now in ${laneName(frame(), plan.target) || mainName(frame())}. ${result.pickMoved ? 'Preferred draft moved; approvals are unchanged' : 'Approvals are unchanged'}`, true);
        } catch (error) {
          closeDialog();
          announce(`${error.message} ${!sending || error.conflict || error.locked ? 'The merge was rejected.' : 'Merge unconfirmed. Reload to check the saved board before trying again.'}`);
        } finally {
          form.inert = false;
          if (sending) {
            saving = false;
            if (unsaved()) void flushSave();
            else { settleWaiters(editSerial); updateSave(); }
          }
        }
      } });
  }

  function renameAlternative(id) {
    const branch = id === MAIN ? null : branchById(frame(), id);
    if (id !== MAIN && !branch) return;
    const current = branch ? branch.name : mainName(frame());
    modal({title: branch ? `Rename alternative ${branch.letter}` : 'Rename main direction',
      body: `<label>Name<input name="name" maxlength="60" autofocus required value="${esc(current)}"></label>`,
      footer: submitButton('Rename'),
      onSubmit(values) {
        const name = trim(values.get('name'));
        if (!name) throw new Error('Enter a name.');
        closeDialog();
        edit(() => renameLane(frame(), id, name), 'Renamed');
      }});
  }

  function discardAlternative(id) {
    const branch = branchById(frame(), id);
    if (!branch) return;
    const ids = new Set(laneCards(frame(), id).map(card => card.id));
    if ([...ids].some(cardId => cardId === frame().pick || activeApproval(frame())?.cardId === cardId)) {
      announce('This alternative holds the pick or an approval. Make it the main direction or choose another draft first.');
      return;
    }
    // A lane discard never asks: anything that depends on its cards blocks it (1.19.6). Remove single cards to confirm instead.
    const pinned = mergeImpact(impactContext(), laneCards(frame(), id)).find((entry) => entry.downstream.length || entry.children.length);
    if (pinned) {
      announce(`${pinned.caption} is used by ${[...pinned.downstream, ...pinned.children.map((title) => `storyboard ${title}`)].join(', ')}. Discard keeps it until that changes.`);
      return;
    }
    edit(() => {
      frame().cards = currentCards().filter(card => !ids.has(card.id));
      pruneShapes(frame());
      prunePhaseLinks(board(), activeStage(), ids);
      pruneBranches(frame());
      for (const cardId of ids) selection.delete(cardId);
    }, `Alternative ${branch.letter} discarded`);
  }

  function laneDetail(card) {
    const branch = branchOf(frame(), card);
    if (branch) {
      const source = named(card.alternativeOf);
      return `<dt>Direction</dt><dd>Alternative ${esc(branch.letter)} · ${esc(branch.name)}${source ? ` · from ${esc(source.caption)}` : ''}</dd>`;
    }
    return frame().branches?.length ? `<dt>Direction</dt><dd>${esc(mainName(frame()))} · main direction</dd>` : '';
  }

  function groupSelection() {
    if (selection.size < 2) return;
    const members = [...selection];
    modal({title:'Frame selection',description:'Drag the frame label to move these cards together. Each item stays editable.',
      body:'<label>Frame name<input name="title" maxlength="70" autofocus required placeholder="Bridge details"></label>',
      footer:submitButton('Create frame'),
      onSubmit(values) {
        const name = trim(values.get('title'));
        if (!name) throw new Error('Name the frame.');
        closeDialog();
        edit(() => { groupCards(frame(), members, name); pruneShapes(frame()); prunePhaseLinks(board(),activeStage()); selection.clear(); }, 'Frame created');
      }});
  }

  function connectObjects(from, to) {
    resetTools();
    if (!to || (from.stage===to.stage && from.cardId===to.cardId)) { render(); return; }
    let added;
    edit(() => {
      added=from.stage===to.stage
        ? linkCards(board().frames[from.stage],from.cardId,to.cardId)
        : linkPhases(board(),from,to);
    }, 'Arrow added');
    if (!added) { render(); announce('These objects are already connected.'); }
  }

  function armArrow(from) {
    connecting=from;
    selectedLink=null;
    hand=false;
    render();
    announce('Choose any card, note or frame in an open phase. Esc cancels.');
  }

  function arrowPan(dx,dy) {
    const y=Math.min(0,view.y-dy);
    if (y===view.y && !dx) return false;
    view={...view,x:view.x-dx,y};
    applyView();
    rememberView();
    return true;
  }

  function deleteLink(id, stage = activeStage()) {
    selectedLink = null;
    edit(() => unlink(stage ? board().frames[stage] : board(), id), 'Arrow removed');
  }

  async function handle(action, value, event) {
    if (action === 'help') {
      modal({title:'Canvas shortcuts',description:'Hoard 2.0',body:`<dl class="sb-details-list">
        <dt>Fold to map</dt><dd>Press Escape to fold this board back into the map.</dd>
        <dt>Delete a storyboard</dt><dd>On the map, swipe it left and press Delete, or keep swiping past the middle. Undo brings it back.</dd>
        <dt>Focus</dt><dd>Double-click an image to draw, add notes and move masked areas.</dd>
        <dt>3D Focus</dt><dd>Click 3D · Parts to browse individual parts. Scale the selection or the whole model. Delete or Backspace removes a selected part. Save revision keeps the edited model as a new draft. 1, 3 and 7 give front, right and top views. 5 switches perspective and orthographic.</dd>
        <dt>3D review</dt><dd>Ctrl or Cmd + click toggles parts. Backspace deletes selected parts. F frames them. G, R and S move, rotate and scale them. L opens lighting. Scaling or deleting saves all current transforms into the new model. Moves and rotations alone stay as proposals. D draws, P pins a note and M marks a region. The original stays in history.</dd>
        <dt>Move around</dt><dd>Drag the background to pan. Scroll to move between phases.</dd>
        <dt>Zoom</dt><dd>Ctrl or Cmd + scroll. F fits this phase. Shift + 1 opens history.</dd>
        <dt>Select</dt><dd>Hold Ctrl, Cmd or Shift while clicking cards or dragging a selection box.</dd>
        <dt>Gates</dt><dd>Drag a gate by its name to move it. The concept stays first. × removes a gate; Undo or Gates brings it back with its work.</dd>
        <dt>Paths</dt><dd>Strings show which card was made from which. Click a card to light its path; the next Make builds from it. Every path keeps its own approvals.</dd>
        <dt>Alternate</dt><dd>Makes a changed version next to the original. Nothing is replaced.</dd>
        <dt>Field size</dt><dd>Drag the dotted line under a field to make it taller or shorter.</dd>
        <dt>Resize</dt><dd>Drag a selected corner. Hold Shift to keep proportions.</dd>
        <dt>Arrange</dt><dd>Ctrl or Cmd + G creates a frame. Drag its label to move the group.</dd>
        <dt>Alternatives</dt><dd>Select a card or frame and press Ctrl or Cmd + D. Create alternative keeps the asset and opens a lane beside the main direction; Duplicate makes a separate copy. With nothing selected, Alternative layout branches the whole phase. Collapse a lane into a stack or make it the main direction. Replace in Main brings single cards in and moves the cards they replace aside. Approvals never change.</dd>
        <dt>Arrow</dt><dd>Drag the round arrow handle on a card, note or frame to another object. You can also click the handle and then the destination. Hold near an edge to scroll.</dd>
        <dt>Add</dt><dd>N adds a sticky note. Click to type, drag its label to move it, or press Esc to finish writing. Paste a screenshot with Ctrl or Cmd + V.</dd>
        <dt>Revisit</dt><dd>Use History for approval history and Duplicate branch. Changes stay drafts until approved.</dd>
      </dl>`});
      return;
    }
    if (action === 'load') { await load(); return; }
    if (!data) return;
    if (action === 'gates' || action.startsWith('gate-')) {
      gatePanel({board:board(),data,stages:stageKeys(board()),legacy:STAGES,dialog,modal,close:closeDialog,edit,button,submit:submitButton,esc,uid,
        reset:()=>{selection.clear();selectedByStage.clear();resetTools();},run:startFlow})(action,value);
    }
    else if (action === 'remove-gate') removeGate(value);
    else if (action === 'accept-gate' || action === 'dismiss-gate') {
      const accepted = action === 'accept-gate';
      edit(()=>gates.answerSuggestion(board(),value,accepted), accepted ? 'Gate added' : 'Suggestion dismissed');
    }
    else if (action === 'clear-run') {delete board().runMessage;enqueueSave();render();}
    else if (action === 'flow-stop') {
      const stage = board().flow.path[0];
      if (board().frames[stage].run) await cancelStep(stage);
      else {stopFlow(board(),'Run stopped');enqueueSave();render();}
    }
    else if (action === 'flow-resume') advance(board());
    else if (action === 'use-model') useModel();
    else if (action === 'measure-gate') recordMeasurement(named(value));
    else if (action === 'clip-cues') clipCues(named(value));
    else if (action === 'link-animation' || action === 'link-effect') openNewBoard(named(value),action==='link-animation'?'animation_layered':'vfx_layered');
    else if (action === 'map') goToMap();
    else if (action === 'toggle-prompt') {
      const card = named(value);
      card.promptOpen = !card.promptOpen;
      enqueueSave();
      render();
    }
    else if (action === 'focus3d') void openFocus3d(named(value));
    else if (action === 'play-card') void playCard(named(value));
    else if (action === 'stage') { closeDialog(); activate(value); }
    else if (action === 'open-step') {
      closeDialog();
      activate(value);
      // With gates, this path can lack a draft while others have one.
      if (stepEmpty(value) || (board().gates && !frame().pick)) await openStart(value);
    }
    else if (action === 'revise-step') openRevise(value);
    else if (action === 'redo-step') await openStart(value, true);
    else if (action === 'retry-step') {
      const { run, cards } = board().frames[value];
      await startTake(value, { card: cards.find((card) => card.id === run?.card), note: run?.note });
    }
    else if (action === 'cancel-step') await cancelStep(value);
    else if (action === 'watch-step') await watchStep(value);
    else if (action === 'close-watch') { watched = null; watchPanel.hidden = true; }
    else if (action === 'cancel-watched') {
      const entry = watchedPhase();
      if (entry) await cancelStep(entry.stage, entry.target);
    }
    else if (action === 'dismiss-step' && board().frames[value]?.run?.error) {
      delete board().frames[value].run;
      enqueueSave();
      render();
    }
    else if (action === 'review-parent') reviewParent();
    else if (action === 'fork') duplicateBranch();
    else if (action === 'alternative') openAlternative();
    else if (action === 'lane-collapse' || action === 'lane-expand') toggleLane(value, action === 'lane-collapse');
    else if (action === 'lane-main') makeMain(value);
    else if (action === 'lane-rename') renameAlternative(value);
    else if (action === 'lane-discard') discardAlternative(value);
    else if (action === 'inspect-history') inspectApproval(value);
    else if (action === 'fold') toggleFold(value);
    else if (action === 'unlink') deleteLink(value);
    else if (action === 'unlink-phase') deleteLink(value, null);
    else if (action === 'group') groupSelection();
    else if (action === 'ungroup') edit(() => {
      ungroup(frame(),value);
      pruneShapes(frame());
      prunePhaseLinks(board(),activeStage());
    }, 'Frame removed. Cards kept.');
    else if (action === 'open-board') { closeDialog(); showBoard(value); }
    else if (action === 'child') { const card = named(value); if (card) openNewBoard(card); }
    else if (action === 'brief') openBrief();
    else if (action === 'stage-settings') openStageSettings();
    else if (action === 'tokens') showUsage();
    else if (action === 'note') addNote();
    else if (action === 'library') await openLibrary();
    else if (action === 'close') closeDialog();
    else if (action === 'undo') reverse();
    else if (action === 'redo') reverse(redos, undos);
    else if (action === 'overview') { resetTools(); saveViewport(); overview = !overview; render(); }
    else if (action === 'upload') openUpload();
    else if (action === 'sample-blockout') {
      closeDialog();
      createCandidates([{ name: 'Crossing blockout', url: '/storyboard-art/whitebox.jpg', kind: 'Illustrative blockout' }]);
    }
    else if (action === 'card') openCard(named(value));
    else if (action === 'compare') compareCards(selectedCards().filter((card) => card.kind !== 'note').map((card) => ({ card, revision: activeRevision(card) })));
    else if (action === 'compare-pick') {
      closeDialog();
      pick(...value.split(':'));
    }
    else if (action === 'use-revision') showVersion(...value.split(':'));
    else if (action === 'restore-revision') restoreRevision(...value.split(':'));
    else if (action === 'timeline-compare') {
      // In timeline order, newest first, so A is the newer revision whichever was ticked first.
      const keys = [...dialog.querySelectorAll('[data-sb-timeline-pick]')].filter((input) => timelineOrder.includes(input) && input.checked).map((input) => input.value);
      if (keys.length !== 2) throw new Error('Choose two revisions to compare.');
      compareTimeline(...keys);
    }
    else if (action === 'timeline-lane') {
      const [cardId, otherId, revisionId] = value.split(':');
      const card = named(cardId);
      if (card) compareTimeline(`${card.id}:${card.revisionId}`, `${otherId}:${revisionId}`);
    }
    else if (action === 'pick') { closeDialog(); pick(value); }

    else if (action === 'verify-source') verifySource(named(value));
    else if (action === 'refresh-source') {
      const card = named(value);
      const rev = liveRevision(activeRevision(card));
      if (!rev?.asset) return;
      const snapshot = await snapshotAsset(rev, true);
      closeDialog();
      createCandidates([{ name: card.caption, kind: rev.kind, asset: rev.asset, sha256: snapshot.sha256 }], { revisionCardId: card.id });
    }
    else if (action === 'move-placement') movePlacement(named(value));
    else if (action === 'remove') removeCards();
    else if (action === 'replace-main') openReplace(value ? [value] : [...selection]);
    else if (action === 'replace-recheck') { const [lane, list] = value.split('|'); closeDialog(); openReplace(list.split(','), lane); }
    else if (action === 'remove-one') { closeDialog(); selection = new Set([value]); removeCards(); }
    else if (action === 'fit-all') fitAll();
    else if (action === 'fit') fitView();
    else if (action === 'zoom-in') zoomAt(ZOOM_STEP, undefined, undefined, true);
    else if (action === 'zoom-out') zoomAt(1 / ZOOM_STEP, undefined, undefined, true);
    else if (action === 'hand') { hand = !hand; render(); }
    else if (action === 'list') { resetTools(); listMode = !listMode; render(); }
    else if (action === 'select-list') selectCard(value, event.shiftKey || event.ctrlKey || event.metaKey);
    else if (action === 'approval') openApproval();
    else if (action === 'save-checks') saveChecks();
    else if (action === 'history') decisionHistory();
    else if (action === 'restore-decision') restoreDecision(value);
    else if (action === 'review') openReview();
    else if (action === 'keep-draft') reviewStatus('Draft');
    else if (action === 'request-changes') reviewStatus('Changes requested');
    else if (action === 'download-review') downloadJSON(handoff(), `hoard-${board().title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-review.json`);
    else if (action === 'agent') { closeDialog(); openAgentForStage(); }
    else if (action === 'blender-sends' || action === 'overview-blender') openBlenderSends(value);
    else if (action === 'captures' || action === 'overview-captures') openCaptures(value);
    else if (action === 'capture-request') openCaptureRequest(value);
    else if (action === 'apply' || action === 'overview-plans') openApply(value);
    else if (action === 'apply-cancel' || action === 'apply-dismiss') {
      await applyJobAction(value, action === 'apply-cancel' ? 'cancel' : 'dismiss');
      render();
      openApply(applyStage);
    }
    else if (action === 'capture-add' || action === 'capture-dismiss' || action === 'capture-cancel') {
      const stage = captures().find((entry) => entry.job.id === value)?.stage;
      if (action === 'capture-add') await addCapture(value);
      else await captureJobAction(value, action === 'capture-dismiss' ? 'dismiss' : 'cancel');
      render();
      if (dialogID === 'captures' || !dialog.open) captures(stage).length ? openCaptures(stage) : closeDialog();
    }
    else if (action === 'blender-add' || action === 'blender-cameras' || action === 'blender-dismiss') {
      const stage = blenderSends().find((send) => send.job.id === value)?.stage;
      if (action === 'blender-add') await addBlenderDraft(value);
      else if (action === 'blender-cameras') addBlenderCameras(value);
      else await dismissBlenderSend(value);
      render();
      if (dialogID === 'blender-sends' || !dialog.open) blenderSends(stage).length ? openBlenderSends(stage) : closeDialog();
    }
    else if (action === 'inherited') {
      const ref = inheritedReference();
      if (ref) modal({ title: ref.title, description: 'Inherited reference', body: preview(ref.revision, { controls: true, height: 245 }),
        footer: button('open-inherited', 'Open source stage', 'arrow', { value: `${ref.boardId}:${ref.stage}` }) });
    }
    else if (action === 'open-inherited') {
      const [boardId, stage] = value.split(':');
      closeDialog();
      showBoard(boardId);
      activate(stage);
    }
    else if (action === 'save-retry') { saveError = null; await flushSave(); }
    else if (action === 'save-conflict') conflictDialog();
    else if (action === 'save-local') downloadJSON(data, 'hoard-local-boards.json');
    else if (action === 'load-remote') { closeDialog(); undos.length = redos.length = 0; saveError = null; rememberLocal(true); await load(); }
  }

  function paintShapes(cards) {
    const stage = activeStage();
    const layer = section()?.querySelector('.sb-shapes');
    const laneLayer = section()?.querySelector('.sb-lanes');
    if (laneLayer) laneLayer.outerHTML = lanes({...frame(), cards});
    if (layer && (frame().groups?.length || frame().links?.length)) {
      layer.outerHTML = shapesMarkup({...frame(), cards: visibleCards({...frame(), cards})}, stage,
        {selectedLink: selectedLink?.stage === stage ? selectedLink.id : undefined});
    }
    if (board().gates || board().links?.length) {
      const links = viewport()?.querySelector('.sb-board-links');
      if (links) links.outerHTML = boardLinks(cards);
    }
  }

  function resizeCard(event, dx, dy) {
    const {source, resize} = gesture;
    const west = resize.includes('w'), north = resize.includes('n');
    const z = view?.z || 1;
    const width = clamp(Math.round(source.w + (west ? -dx : dx)/z), 134, 6000);
    const minH = source.kind === 'note' ? 100 : 60;
    const height = clamp(Math.round(event.shiftKey ? source.h * width / source.w :
      source.h + (north ? -dy : dy)/z), minH, 6000);
    gesture.newSize = {w:width, h:height,
      x:source.x + (west ? source.w-width : 0), y:source.y + (north ? source.h-height : 0)};
    const node = section().querySelector(`[data-sb-card="${CSS.escape(source.id)}"]`);
    const changed = {...source, ...gesture.newSize};
    node.style.cssText = position(changed);
    const visual = node.querySelector('.sb-preview') || node;
    visual.style.height = height + 'px';
    paintShapes(currentCards().map(item => item === source ? changed : item));
  }

  const worldY = (clientY) => (clientY - viewport().getBoundingClientRect().top - view.y) / view.z;

  // Move a gate by its name. The dotted line where it would land lights up.
  function startGateDrag(area, stage, event) {
    const from = stageKeys(board()).indexOf(stage), start = worldY(event.clientY);
    const lines = [...phaseLayout.values()].map(layout => layout.top).concat([...phaseLayout.values()].at(-1).bottom);
    const node = section(stage), grip = node.querySelector('[data-gate-grip]');
    let to = from;
    const drag = dragVertically(area, {worldY, pan: arrowPan, paint(y) {
      const line = nearestLine(lines, y, gates.startsWithConcept(board()) ? 1 : 0);
      to = line > from ? line - 1 : line;
      node.classList.add('is-moving-gate');
      grip.style.translate = `0 ${(y - start) * view.z}px`;
      area.querySelectorAll('.sb-phase-chrome').forEach((chrome, index) => chrome.classList.toggle('is-drop-line', to !== from && index === line));
    }});
    return {begin: () => gates.assertNoFlow(board()), move: drag.move, finish(commit) {
      drag.stop();
      node.classList.remove('is-moving-gate');
      grip.style.translate = '';
      area.querySelector('.is-drop-line')?.classList.remove('is-drop-line');
      if (!commit || to === from) return;
      const camera = view;
      edit(() => gates.moveGate(board(), stage, to), `${detailsFor(stage).label} moved`);
      // render() follows the active gate. After a drag the board stays put, so the gate is where it was dropped.
      view = camera;
      applyView();
      rememberView();
    }};
  }

  function startFieldResize(area, stage, event) {
    const source = board().frames[stage], before = source.height;
    const {top, bottom, least} = phaseLayout.get(stage);
    const grab = bottom - worldY(event.clientY);
    const resize = (height) => { if (height) source.height = height; else delete source.height; };
    const drag = dragVertically(area, {worldY, pan: arrowPan, paint(y) {
      // Back at its cards, the field follows them again.
      const height = Math.max(least, Math.round(y + grab - top));
      resize(source.cards.length && height === least ? 0 : height);
      placeFields();
    }});
    return {move: drag.move, finish(commit) {
      drag.stop();
      const height = source.height;
      resize(before);
      if (commit) edit(() => resize(height));
      else placeFields();
    }};
  }

  // Follow a resize without redrawing the cards.
  function placeFields() {
    phaseLayout = layoutPhases([...phaseLayout.keys()]);
    for (const [stage, {top}] of phaseLayout) section(stage).style.top = `${top}px`;
    host.querySelector('.sb-field-end').style.top = `${[...phaseLayout.values()].at(-1).bottom}px`;
    const links = viewport().querySelector('.sb-board-links');
    if (links) links.outerHTML = boardLinks();
  }

  function updateGesture(event) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const dx = event.clientX - gesture.clientX;
    const dy = event.clientY - gesture.clientY;
    if (!gesture.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    if (gesture.vertical) {
      if (!gesture.moved) {
        try { gesture.vertical.begin?.(); }
        catch (error) { gesture = null; announce(error.message); return; }
        viewport().setPointerCapture(event.pointerId);
      }
      gesture.moved = true;
      gesture.vertical.move(event);
      return;
    }
    gesture.moved = true;
    if (gesture.wire) { gesture.wire.move(event); return; }
    if (gesture.resize) { resizeCard(event, dx, dy); return; }
    if (gesture.box) {
      const p = worldPoint(event.clientX,event.clientY);
      const start = gesture.box;
      const left = Math.min(start.x,p.x), top = Math.min(start.y,p.y);
      const right = Math.max(start.x,p.x), bottom = Math.max(start.y,p.y);
      gesture.marquee.style.cssText = `left:${left}px;top:${top}px;width:${right-left}px;height:${bottom-top}px`;
      gesture.selection = new Set(selection);
      for (const card of shownCards()) {
        if (card.x < right && card.y < bottom && card.x+card.w > left && card.y+card.h+(card.kind === 'note'?0:55) > top) {
          gesture.selection.add(card.id);
        }
      }
      return;
    }
    if (gesture.pan) {
      view = { x: gesture.view.x + dx, y: gesture.view.y + dy, z: gesture.view.z };
      viewport()?.classList.add('is-grabbing');
      applyView();
      return;
    }
    const scale = view?.z || 1;
    const slides = gesture.dragging;
    for (const card of slides) {
      const node = section().querySelector(`[data-sb-card="${CSS.escape(card.id)}"]`);
      if (node) node.style.translate = `${dx / scale}px ${dy / scale}px`;
    }
    paintShapes(currentCards().map(item => slides.includes(item) ? {...item, x:item.x+dx/scale, y:item.y+dy/scale} : item));
    if (gesture.source?.kind === 'note' && slides.length === 1 && document.elementsFromPoint) {
      const stack = document.elementsFromPoint(event.clientX, event.clientY);
      const target = stack.map((el) => el.closest('[data-sb-card]')).find((el) =>
        el && section().contains(el) && el.dataset.sbCard !== gesture.source.id && named(el.dataset.sbCard)?.kind !== 'note');
      gesture.pin = target?.dataset.sbCard;
      root.querySelector('.sb-card.is-pin-target')?.classList.remove('is-pin-target');
      target?.classList.add('is-pin-target');
    }
  }

  function finishGesture(event, cancel = false) {
    const done = gesture;
    if (!done || done.pointerId !== event.pointerId) return;
    gesture = null;
    if (refreshDeferred) queueMicrotask(refreshHeaders);
    viewport()?.classList.remove('is-grabbing');
    if (done.vertical) {
      if (done.moved) done.vertical.finish(!cancel);
      return;
    }
    if (done.wire) {
      const to=done.wire.finish(cancel ? null : event);
      if (!cancel && !done.moved) armArrow(done.from);
      else if (to) connectObjects(done.from,to);
      return;
    }
    if (cancel) {
      if (done.pan) view = done.view;
      render();
      return;
    }
    if (done.box || (done.group && !done.moved)) {
      selection = done.selection;
      render();
      return;
    }
    if (done.resize) {
      if (done.newSize) edit(() => Object.assign(done.source, done.newSize));
      return;
    }
    if (!done.moved) {
      if (done.source) {
        if (!done.multi && done.source.kind === 'note' && !done.header) {
          lastTap = null;
          writeNote(done.source);
        } else if (!done.multi && done.source.kind !== 'note' && (event.detail > 1 || (lastTap?.card === done.source && performance.now() - lastTap.time < 340))) {
          lastTap = null;
          void openFocus3d(done.source);
        } else {
          lastTap = done.multi ? null : { card: done.source, time: performance.now() };
          selectCard(done.source.id, done.multi, true);
        }
      } else if (selection.size) {
        selection.clear();
        render();
      }
      return;
    }
    if (done.pan) {
      trackCamera();
      rememberView();
      return;
    }
    const scale = view?.z || 1;
    const dx = Math.round((event.clientX - done.clientX) / scale);
    const dy = Math.round((event.clientY - done.clientY) / scale);
    edit(() => {
      for (const card of done.dragging) { card.x += dx; card.y += dy; }
      const pin = named(done.pin);
      if (pin) done.source.pin = { cardId: pin.id, revisionId: pin.revisionId };
      selection = done.selection;
    });
    if (!dx && !dy && !done.pin) render();
  }

  let lastTap;
  root.addEventListener('pointerdown', (event) => {
    const area = event.target.closest('.sb-viewport');
    const handle=event.target.closest('[data-arrow-handle]');
    const grip = !connecting && !hand && !space && event.button === 0 && event.target.closest('[data-gate-grip], [data-field-line]');
    if (!data || !area || listMode || (!handle && !grip && event.target.closest('button, input, video, .sb-nav, .sb-empty, .sb-prompt-text')) || (event.button !== 0 && event.button !== 1)) return;
    if (gesture || (dialog.open && dialogID !== 'library')) return;
    stopCamera();
    if (grip) {
      const {gateGrip, fieldLine: line} = grip.dataset;
      gesture = {pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, moved: false,
        vertical: line ? startFieldResize(area, line, event) : startGateDrag(area, gateGrip, event)};
      return;
    }
    const phase = event.target.closest('[data-sb-section]');
    if (phase) focusSection(phase);
    if (!connecting && !hand && !space && !event.altKey && !event.ctrlKey && !event.metaKey &&
        event.target.matches('.sb-note-body') && event.target === document.activeElement) return;
    const source = named(event.target.closest('[data-sb-card]')?.dataset.sbCard);
    const frameId = event.target.closest('[data-group-id]')?.dataset.groupId;
    const laneId = !frameId && event.target.closest('[data-branch-id]')?.dataset.branchId;
    const group = frameId || laneId || undefined;
    const link = event.target.closest('[data-link-id]');
    const resize = event.target.closest('[data-resize]')?.dataset.resize;
    const object=arrowObject(event.target);
    if (object && !space && event.button===0 && (connecting || handle || event.altKey)) {
      event.preventDefault();
      lastTap=null;
      if (connecting) return connectObjects(connecting,endpoint(object));
      const from=endpoint(object);
      gesture={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,
        from,wire:startArrow(area,object,arrowPan),moved:false};
      area.setPointerCapture(event.pointerId);
      return;
    }
    if (link && !hand && !space && event.button === 0) {
      event.preventDefault();
      selectedLink = {id: link.dataset.linkId, stage: link.hasAttribute('data-cross-phase') ? null : activeStage()};
      selection.clear();
      render();
      return;
    }
    if (selectedLink) {
      selectedLink = null;
      area.querySelector('.sb-link.is-selected')?.classList.remove('is-selected');
    }
    const multi = event.shiftKey || event.ctrlKey || event.metaKey;
    const box = multi && !source && !group && !hand && !space && event.button === 0;
    if (box && !phase) focusPhase(stageAt(event.clientY));
    const pan = !resize && (hand || space || event.button === 1 || (!source && !group && !box));
    const nextSelection = frameId ? new Set(groupIds(frame(),frameId)) : laneId ? new Set(laneCards(frame(),laneId).map(card => card.id)) :
      !source || selection.has(source.id) ? new Set(selection) : multi ? new Set([...selection, source.id]) : new Set([source.id]);
    const dragging = pan ? [] : currentCards().filter(card => nextSelection.has(card.id) || nextSelection.has(card.pin?.cardId));
    gesture = { pointerId: event.pointerId, source: pan ? null : source, header: !!event.target.closest('.sb-note-kicker'), pan, dragging, group, resize, selection: nextSelection, multi,
      view: { ...(view || DEFAULT_VIEW) }, clientX: event.clientX, clientY: event.clientY, moved: false };
    if (box) {
      gesture.box = worldPoint(event.clientX,event.clientY);
      gesture.marquee = document.createElement('div');
      gesture.marquee.className = 'sb-marquee';
      section()?.querySelector('.sb-phase-content')?.append(gesture.marquee);
    }
    area.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  root.addEventListener('pointermove', (event) => {
    if (!overview && data && event.target.closest('.sb-viewport') === viewport()) pointer = { x: event.clientX, y: event.clientY };
    updateGesture(event);
  });
  root.addEventListener('pointerup', (event) => finishGesture(event));
  root.addEventListener('pointercancel', (event) => finishGesture(event, true));
  root.addEventListener('lostpointercapture', event => {
    if (gesture?.wire && event.target===viewport()) finishGesture(event,true);
  });
  function cancelArrow() {
    if (!gesture?.wire) return;
    const current=gesture;
    gesture=null;
    current.wire.finish(null);
    const area=viewport();
    if (area?.hasPointerCapture?.(current.pointerId)) area.releasePointerCapture(current.pointerId);
  }
  window.addEventListener('blur',cancelArrow);
  root.addEventListener('wheel', (event) => {
    if ((event.target.closest('.sb-prompt-text') || (event.target === document.activeElement && event.target.matches('.sb-note-body'))) && !event.ctrlKey && !event.metaKey) return;
    if (!view || (gesture && !gesture.wire) || listMode || !event.target.closest('.sb-viewport') || (dialog.open && dialogID !== 'library')) return;
    event.preventDefault();
    const mode = event.deltaMode || 0;
    const multiplier = mode === 1 ? 18 : mode === 2 ? viewport().clientHeight : 1;
    const dx = (event.deltaX || 0) * multiplier;
    const dy = (event.deltaY || 0) * multiplier;
    if (gesture?.wire) {
      arrowPan(dx,dy);
      gesture.wire.refresh();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      zoomAt(wheelZoomFactor(event.deltaY || 0, mode), event.clientX, event.clientY);
    } else {
      const sideways = event.shiftKey && !dx;
      const locked = wheelLock(sideways ? dy : dx, sideways ? 0 : dy, event.timeStamp || performance.now());
      if (locked.dx || locked.dy) scrollCamera(locked.dx, locked.dy, mode > 0);
    }
  }, { passive: false });

  root.addEventListener('dragover', (event) => {
    const target = event.target.closest('.sb-viewport');
    if (!target || (!event.dataTransfer.types.includes(ITEM_MIME) && !event.dataTransfer.types.includes('Files'))) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    target.classList.add('is-drop');
  });
  root.addEventListener('dragleave', (event) => {
    const target = event.target.closest('.sb-viewport');
    if (target && !target.contains(event.relatedTarget)) target.classList.remove('is-drop');
  });
  root.addEventListener('drop', (event) => {
    const target = event.target.closest('.sb-viewport');
    if (!target) return;
    target.classList.remove('is-drop');
    const encoded = event.dataTransfer.getData(ITEM_MIME);
    const files = Array.from(event.dataTransfer.files);
    if (!encoded && !files.length) return;
    event.preventDefault();
    const phase = event.target.closest('[data-sb-section]');
    if (phase && !phase.classList.contains('is-folded')) focusSection(phase);
    else focusPhase(stageAt(event.clientY));
    const point = worldPoint(event.clientX, event.clientY);
    if (encoded) {
      try {
        const dropped = JSON.parse(encoded);
        const items = Array.isArray(dropped) ? dropped : [dropped];
        items.forEach((item, index) => addItem(item, { x: point.x + index * 300, y: point.y }));
      } catch { announce('This library item could not be added.'); }
    } else openUpload({ files, point });
  });

  root.addEventListener('focusin', event => {
    if (!event.target.closest('[data-sb-action=fold]')) focusSection(event.target.closest('[data-sb-section]'));
  });
  root.addEventListener('click', (event) => {
    if (event.detail===0 && event.target.closest('[data-arrow-handle]')) {
      const object=arrowObject(event.target);
      if (connecting) connectObjects(connecting,endpoint(object));
      else armArrow(endpoint(object));
      return;
    }
    const control = event.target.closest('[data-sb-action]');
    if (!control) return;
    if (control.dataset.sbAction !== 'fold') focusSection(control.closest('[data-sb-section]'));
    void handle(control.dataset.sbAction, control.dataset.sbValue, event).catch((error) => {
      if (dialog.open) failDialog(error);
      else announce(error.message || 'This board action failed.');
    });
  });
  root.addEventListener('error', (event) => {
    const media = event.target;
    if (!['IMG', 'VIDEO'].includes(media.tagName)) return;
    const placeholder = media.parentElement.querySelector('.sb-preview-placeholder');
    if (!placeholder) return;
    media.hidden = true;
    placeholder.hidden = false;
  }, true);

  dialog.addEventListener('submit', (event) => {
    if (event.target !== dialog.querySelector('form')) return;
    event.preventDefault();
    if (!dialogSubmit) return;
    const submit = event.submitter || event.target.querySelector('button[type=submit]');
    const form = event.target;
    const handler = dialogSubmit;
    if (submit) submit.disabled = true;
    const alert = form.querySelector('.sb-error');
    if (alert) alert.hidden = true;
    Promise.resolve().then(() => handler(new FormData(form), form, submit)).catch(failDialog).finally(() => { if (submit) submit.disabled = false; });
  });
  root.addEventListener('change', chooseBuild);
  dialog.addEventListener('change', chooseBuild);
  dialog.addEventListener('change', (event) => {
    if (event.target.matches?.('[data-sb-replace-lane]')) { const ids = event.target.dataset.ids.split(','); const lane = event.target.value; closeDialog(); void openReplace(ids, lane); return; }
    if (!event.target.matches?.('[data-sb-timeline-pick]')) return;
    const picks = [...dialog.querySelectorAll('[data-sb-timeline-pick]')];
    if (event.target.checked) timelineOrder = [...timelineOrder.filter((input) => input !== event.target && input.checked), event.target];
    while (timelineOrder.filter((input) => input.checked).length > 2) timelineOrder.shift().checked = false;
    timelineOrder = timelineOrder.filter((input) => input.checked && picks.includes(input));
    const compareButton = dialog.querySelector('[data-sb-action="timeline-compare"]');
    if (compareButton) compareButton.disabled = timelineOrder.length !== 2;
  });
  dialog.addEventListener('input', (event) => {
    if (dialogID !== 'compare' || event.target.name !== 'zoom') return;
    for (const media of dialog.querySelectorAll('.sb-compare-tile img, .sb-compare-tile video, .sb-compare-tile .sb-markup-layer')) media.style.transform = `scale(${Number(event.target.value)})`;
  });
  dialog.addEventListener('close', () => { if (!dialog.open) closeDialog(); });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); if (!dialog.querySelector('form')?.inert) closeDialog(); });

  function visible() { return !!data && root.getClientRects().length > 0 && !root.closest('[hidden]'); }
  function typing(target) { return !!target.closest?.('input, textarea, select, [contenteditable=true]'); }
  function otherDialog() { return document.querySelector('dialog[open]:not(.sb-dialog)'); }
  document.addEventListener('keydown', (event) => {
    if (gesture?.wire && event.key==='Escape') {event.preventDefault();cancelArrow();return;}
    if (gesture?.vertical && event.key === 'Escape') { event.preventDefault(); finishGesture({pointerId: gesture.pointerId}, true); return; }
    if (!visible() || dialog.open || otherDialog() || gesture || typing(event.target) || event.defaultPrevented || mapActive) return;
    if (overview) {
      if (event.key === 'Escape') { event.preventDefault(); overview = false; render(true); }
      return;
    }
    const key = event.key.toLowerCase();
    if (key === 'delete' || key === 'backspace') {
      event.preventDefault();
      if (selectedLink) deleteLink(selectedLink.id, selectedLink.stage); else removeCards();
    }
    else if ((event.metaKey || event.ctrlKey) && key === 'g') { event.preventDefault(); groupSelection(); }
    else if ((event.metaKey || event.ctrlKey) && key === 'd' && !event.shiftKey) { event.preventDefault(); openAlternative(); }
    else if (key === 'escape' && (connecting || selectedLink)) { event.preventDefault(); resetTools(); render(); }
    else if (event.shiftKey && event.code === 'Digit1') { event.preventDefault(); saveViewport(); overview = true; render(); }
    else if ((event.metaKey || event.ctrlKey) && key === 'z') { event.preventDefault(); if (event.shiftKey) reverse(redos, undos); else reverse(); }
    else if ((event.metaKey || event.ctrlKey) && key === 'y') { event.preventDefault(); reverse(redos, undos); }
    else if (event.metaKey || event.ctrlKey || event.altKey) return;
    else if (key === 'n') { event.preventDefault(); addNote(pointer && worldPoint(pointer.x, pointer.y)); }
    else if (key === ' ' && !event.target.closest('button')) { event.preventDefault(); space = true; }
    else if (key === 'f') { event.preventDefault(); fitView(); }
    else if (key === '+' || key === '=') { event.preventDefault(); zoomAt(ZOOM_STEP, undefined, undefined, true); }
    else if (key === '-') { event.preventDefault(); zoomAt(1 / ZOOM_STEP, undefined, undefined, true); }
    else if (key === 'escape' && selection.size) { selection.clear(); render(); }
    else if (key === 'escape') { event.preventDefault(); goToMap(); }
    else if (key === 'enter' && event.target.matches('[data-sb-card]')) {
      event.preventDefault();
      focusSection(event.target.closest('[data-sb-section]'));
      if (connecting) return connectObjects(connecting,endpoint(event.target));
      const card = named(event.target.dataset.sbCard);
      if (card?.kind === 'note') writeNote(card);
      else void openFocus3d(card);
    }
    else if (event.key.startsWith('Arrow') && selection.size) {
      event.preventDefault();
      const amount = event.shiftKey ? 10 : 1;
      moveCardKeyboard(key === 'arrowleft' ? -amount : key === 'arrowright' ? amount : 0,
        key === 'arrowup' ? -amount : key === 'arrowdown' ? amount : 0);
      const id = selectedCards()[0]?.id;
      if (id) section()?.querySelector(`[data-sb-card="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keyup', (event) => { if (event.key === ' ') space = false; });
  document.addEventListener('paste', async (event) => {
    if (!visible() || mapActive || dialog.open || otherDialog() || gesture || typing(event.target) || overview) return;
    const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith('image/'));
    if (!files.length) return;
    event.preventDefault();
    const id = board().id, stage = activeStage();
    const area = viewport()?.getBoundingClientRect();
    const point = pointer ? worldPoint(pointer.x, pointer.y) : area && worldPoint(area.left+area.width/2,area.top+area.height/2);
    if (point) { point.x -= 140; point.y -= 90; }
    const results = await Promise.allSettled(files.map(readUpload));
    const added = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    const destination = data.boards.find(b => b.id === id);
    if (destination && added.length) createCandidates(added, {point, toBoard:destination, toStage:stage});
    const failed = results.find(r => r.status === 'rejected');
    if (failed) announce(failed.reason?.message || 'Could not paste this image.');
  });
  window.addEventListener('blur', () => { space = false; });
  window.addEventListener('hoard-library-changed', () => { if (data) void refreshAssets(); });
  new ResizeObserver(() => {
    if (visible() && !mapActive && !overview && !gesture && !isFolding(host)) {
      if (!view) fitView(false);
      else applyView();
    }
  }).observe(root);
  await load();
  void fetch('/api/jobs', { cache: 'no-store' }).then((response) => response.json()).then(({ tools, jobs }) => {
    updateUsage(jobs);
    blenderFound = !!tools?.blender;
    unrealLive = !!tools?.unreal;
    if (blenderFound || unrealLive || usageJobs.size) render();
  }).catch(() => {});
  void watchRuns();
  // The editor is the single writer for both UI and MCP. A command never
  // launches a second CLI, and a competing editor must win the save first.
  let polling = false;
  function canReceive() {
    return root.isConnected && data && !mapActive && !overview && !gesture && !dialog.open &&
      board().control && !board().flow && !Object.values(board().frames).some(frameRunning) &&
      !saving && !pendingSave && !saveError && !unsaved();
  }
  async function pollGateCommands() {
    if (polling || !canReceive()) return;
    polling = true;
    const target = board(), revision = serverRevision;
    try {
      const response = await fetch('/api/jobs/gate-command',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision,board:target.id})});
      if (!response.ok) return;
      const {command:c, commandHandle} = await response.json();
      if (!c) return;
      if (!canReceive() || target!==board() || revision!==serverRevision) {
        if (commandHandle) await fetch('/api/jobs/gate-command', {method:'POST',
          headers:{'Content-Type':'application/json'}, body:JSON.stringify({declineHandle:commandHandle})});
        return announce('Board changed. Request the client action again.');
      }
      const index = target.gates.findIndex(g=>g.id===c.gate);
      if (index < 0) return;
      if (c.action==='run') {
        const path = gates.range(target,c.gate,c.through || c.gate,c.skip);
        const directed = c.card || c.note ? {card:c.card, revision:c.revision_id, note:c.note || ''} : null;
        startFlow({commandHandle,directed,path,skip:c.skip || [],budget:c.budget || 1,paired:true,client:target.control,policy:'default'});
      } else edit(()=>{
        if (c.action==='move') gates.moveGate(target,c.gate,c.position-1);
        else if (c.action==='review') target.gates[index].review=c.review;
        else if (c.action==='suggest') gates.suggestGate(target,c,'g_'+uid());
      },c.action==='suggest' ? 'New gate suggestion' : 'Gates updated by '+target.control);
    } catch (error) {
      if (canReceive()) announce(error.message || 'Client control is unavailable.');
    } finally { polling = false; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void pollGateCommands(); });
  window.addEventListener('focus', pollGateCommands);
  setInterval(pollGateCommands,2000)?.unref?.();
  void refreshAssets();
  void refreshBlenderSends();
  // unref: under Node (tests) the poll must not keep the process alive; browsers return a number and skip it.
  setInterval(() => void refreshBlenderSends(), 15000)?.unref?.();
  window.addEventListener('focus', () => void refreshBlenderSends());
  // Open a board at the phase that holds a card and select it, for Library's Hoard assets.
  function reveal({ board: boardId, stage, card: cardId } = {}) {
    const target = data?.boards.find((entry) => entry.id === boardId);
    const card = target?.frames[stage]?.cards.find((entry) => entry.id === cardId);
    if (!card) throw new Error('This card is no longer on its storyboard.');
    // A card in a collapsed alternative is shown by expanding its lane.
    const lane = branchOf(target.frames[stage], card);
    if (lane?.collapsed) { lane.collapsed = false; enqueueSave(); }
    closeDialog();
    showBoard(boardId);
    if (stage !== activeStage()) activate(stage);
    selection = new Set([card.id]);
    render();
    showAddedCard(card);
  }

  return { addItem, goToMap, reveal, refresh() { if (visible() && !mapActive && !view) fitView(false); void refreshAssets(); } };
}
