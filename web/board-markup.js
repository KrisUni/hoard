// The board's HTML: menu, phases, cards, list and history, as strings. It reads the board and changes nothing.
// board-view.js puts the result on the page. The markup of dialogs stays with each dialog.
import { MAIN, branchOf, laneLabel, laneOf, visibleCards } from './alternatives.js';
import { planState, reviewSteps } from './apply.js';
import { button, esc, icon, matchMedia, modelURL, moves, position, preview } from './board-elements.js';
import { RECIPES, stageKeys } from './board-stages.js';
import * as gates from './gates.js';
import { historyMarkup } from './history.js';
import { fitsPath, offPath, stringsMarkup } from './paths.js';
import { activeApproval, activeRevision, approvedLabel } from './revisions.js';
import { arrowHandle, phaseLinksMarkup, shapesMarkup } from './shapes.js';

// Lower case inside a sentence, but UVs and QA stay as written.
export const inline = (label) => /^[A-Z][a-z]/.test(label) ? label[0].toLowerCase() + label.slice(1) : label;

// The exact prompt behind the version on show. The job keeps it, so older versions have it too.
// A version that a person saved, like a 3D review, shows the prompt of the version it came from.
export function originatingJob(card, revision) {
  for (let depth = 0; revision && depth < card.revisions.length; depth++) {
    if (revision.jobId) return revision.jobId;
    revision = card.revisions.find(r => r.id === revision.parent);
  }
}

// The editor passes:
//   getData(), getBoard(), getLayout()  the document, the open board and the phases drawn now
//   getState()                          {overview, listMode, hand, connecting, selectedLink}: how the board is shown
//   getSelection(stage)                 the ids of the selected cards of a phase
//   history                             from createBoardHistory, for the undo and redo buttons
//   getJob(id), usageLabel(), liveMarkup(run)  what is known about agent jobs
//   blenderSends(stage), captures(stage), plans(stage)  what waits for a phase
//   buildChoice(stage), lanes(frame)    markup that dialogs or a drag use too
// The rest answers questions about the board: details, inputs, approvals and what can start.
export function createBoardMarkup({ getData, getBoard, getLayout, getState, getSelection, history, getJob, usageLabel, liveMarkup,
  blenderSends, captures, plans, buildChoice, lanes, detailsFor, labelsFor, isMesh, stale, locked, liveRevision, decisionFor,
  parentRevision, inheritedReference, earlierBlocker, frameRunning, shownRuns, runsStep, canStart, cannotStart, stepEmpty, rerunCard, getConnectLabel }) {
  // The Make button of a step. With no agent to run it, it leads to Connections.
  const startButton = (stage, label, options) => getConnectLabel()
    ? button('connect-agent', getConnectLabel(), 'sparkle', { css: 'sb-primary' })
    : button('open-step', label, 'sparkle', { css: 'sb-primary', value: stage, ...options });
  function menuBar() {
    const {overview} = getState();
    const compact = { css: 'sb-quiet', compact: true };
    return `<header class="sb-command" aria-label="Storyboard tools"><div class="sb-actions">
      ${button('library', 'Library', 'library', compact)}${button('note', 'Note', 'plus', compact)}${button('undo', 'Undo', 'undo', { ...compact, disabled: !history.canUndo })}${button('redo', 'Redo', 'redo', { css: 'sb-quiet', iconOnly: true, disabled: !history.canRedo })}
      ${button('overview', 'History', 'history', { ...compact, pressed: overview })}
      ${gates.modeFor(getBoard().recipe) ? button('gates','Gates','list',compact) : ''}
      ${getBoard().gates && !getBoard().flow ? button('gate-run','Run…','sparkle',compact) : ''}<button type="button" class="sb-btn sb-quiet sb-help" data-sb-action="help" title="Canvas shortcuts" aria-label="Canvas shortcuts">?</button>
      </div><div class="sb-actions">${button('tokens', usageLabel(), '', { css:'sb-quiet', title:'View token usage for this board' })}<span class="sb-status" role="status"></span></div></header>${flowBar()}${(getBoard().stops || []).map(stoppedBar).join('')}${(getBoard().suggestedGates || []).map(suggestionBar).join('')}${stageKeys(getBoard()).map(runBar).join('')}`;
  }

  function stoppedBar(stop) {
    const action = {value:stop.id, css:'sb-quiet'};
    const stage = getBoard().frames[stop.stage] && detailsFor(stop.stage)?.label;
    const checkpoint = stop.checkpoint;
    const state = stop.failed ? 'Interrupted' : 'Stopped';
    const detail = checkpoint ? checkpoint.files+(checkpoint.files===1 ? ' file saved' : ' files saved') : stop.job ? 'No saved draft' : 'Progress saved';
    return `<div class="sb-run-bar" data-stopped="${esc(stop.id)}">
      <span role="status">${esc(stage || 'Removed gate')} · ${state} · ${detail}</span>
      ${stage && checkpoint?.draft ? button('review-stop','Review draft','image',action) : ''}
      ${stage && (checkpoint || !stop.job) ? button('resume-stop','Resume','sparkle',action) : ''}
      ${stage && stop.job && !stop.flow?.commandHandle ? button('restart-stop','Start over','redo',action) : ''}
      ${button('hide-stop','Dismiss','close',{...action, iconOnly:true})}</div>`;
  }

  function flowBar() {
    const target = getBoard(), flow = target.flow;
    if (!flow) return target.runMessage ? `<div class="sb-run-bar"><span role="status">${esc(target.runMessage)}</span>${button('clear-run','Dismiss','close')}</div>` : '';
    const stage = flow.path[0];
    const next = flow.path.find(id=>gates.pauseAt(target,id,flow)) || flow.path.at(-1);
    const text = [flow.reason || 'Running', 'Next stop · '+detailsFor(next).label,
      flow.client && (flow.client+(flow.paired?' · MCP':' · CLI')),flow.budget+' jobs left'].filter(Boolean).join(' · ');
    return `<div class="sb-run-bar">${button('stage',detailsFor(stage).label,'down',{value:stage})}
      <span role="status">${esc(text)}</span>${frameRunning(target.frames[stage]) ? '' : button('flow-resume','Continue')}
      ${button('flow-stop','Stop run','close')}</div>`;
  }

  function suggestionBar({id,after,label,reason,kind}) {
    const board = getBoard();
    const previous = board.gates.find(g=>g.id===after);
    const place = previous?.label;
    const tool = kind || previous?.kind;
    const mode = gates.modes[gates.kindModes[tool]];
    const toolset = tool ? ` Toolset: ${gates.instance(tool).label}${mode ? ' ('+mode+')' : ''}` : '';
    const repeated = board.gates.some(g=>g.kind===kind) ? ', already on this board' : '';
    return `<div class="sb-run-bar sb-suggestion"><span role="status"><b>Suggested gate: ${esc(label)}</b>${place ? ' after '+esc(place) : ''}. ${esc(reason)}${toolset && esc(toolset+repeated)+'.'}</span>
      ${button('accept-gate','Accept','check',{value:id})}${button('dismiss-gate','Dismiss','close',{value:id})}</div>`;
  }

  // The stage can be off screen or folded while its job is running.
  function runBar(stage) {
    return shownRuns(stage).map(run => runMarkup(stage, run)).join('');
  }

  function runMarkup(stage, run) {
    const name = detailsFor(stage).label;
    const label = [run.agentName, run.card ? (getBoard().gates ? `Alternate of ${name}` : `Revising ${name}`) : name].filter(Boolean).join(' · ');
    const action = { value: run.job, css: 'sb-quiet' };
    return `<div class="sb-run-bar${run.error ? ' is-error' : ''}" data-run-stage="${esc(stage)}">
      ${run.error ? '' : '<i class="sb-spinner" aria-hidden="true"></i>'}
      ${button('stage', label, 'down', { ...action, value: stage, title: `Show ${name}` })}
      ${run.error
        ? `<span role="alert" title="${esc(run.error)}">${esc(run.error)}</span>${button('watch-step','Log','list',action)}${button('retry-step','Retry','sparkle',action)}${button('dismiss-step','Dismiss','close',{...action, iconOnly:true})}`
        : `<span role="status" data-sb-live="${esc(run.job)}">${liveMarkup(run)}</span>${button('watch-step','Watch','list',action)}${button('cancel-step','Stop','close',action)}`}
    </div>`;
  }

  function canvasMarkup(stages) {
    const {connecting, hand, listMode} = getState();
    return `<div class="sb-viewport${connecting ? ' is-connecting' : ''}${hand ? ' is-hand' : ''}${listMode ? ' is-list' : ''}" data-board="${esc(getBoard().id)}" tabindex="0" aria-label="Storyboard canvas">
      <div class="sb-world">${stages.map(stageMarkup).join('')}<div class="sb-phase-chrome sb-field-end" style="top:${getLayout().get(stages.at(-1)).bottom}px">${fieldLine(stages.at(-1))}</div>${boardLinks()}</div>
      ${listMode ? `<div class="sb-list-pane">${listMarkup(getBoard().stage)}${footerMarkup(getBoard().stage)}</div>` : ''}${zoomMarkup()}</div>`;
  }

  function stageMarkup(stage) {
    const {selectedLink} = getState();
    const source = getBoard().frames[stage];
    const details = detailsFor(stage);
    const accepted = activeApproval(source);
    const draftChanged = accepted && (source.pick !== accepted.cardId ||
      source.cards.find(card => card.id === source.pick)?.revisionId !== accepted.revisionId);
    const approvedStatus = accepted?.id === 'example-'+stage ? 'Demo approval' : approvedLabel(accepted);
    const status = source.passed ? (stale(source.passed) || !gates.output(getBoard(),stage) ? 'Needs review' : 'Used without approval') : accepted ? (stale(accepted) ? 'Needs review' : draftChanged ? 'Approval pinned · Draft changed' : approvedStatus) : source.cards.some(c=>c.kind!=='note') || shownRuns(stage).some(run=>!run.error) ? '' : cannotStart(stage);
    const layout = getLayout().get(stage);
    const folded = layout.folded;
    const ref = inheritedReference(stage);
    const reference = ref ? `<button type="button" class="sb-lock" data-sb-action="inherited" title="Open inherited reference: ${esc(ref.title)}">${preview(ref.revision, { label: ref.title })}<span class="sb-lock-label">${esc(ref.title)}</span>${icon('lock', 12)}</button>` : '';
    // A click on the name of a gate renames it, so an approved gate folds on its arrow. Classic phases have fixed names.
    const foldName = `${folded ? 'Expand' : 'Collapse'} ${esc(details.label)}`;
    const fold = (css, text) => accepted ? `<button type="button" class="sb-btn sb-quiet ${css}" data-sb-action="fold" data-sb-value="${esc(stage)}" aria-expanded="${!folded}" title="${foldName}"${text ? '' : ` aria-label="${foldName}"`}>${icon(folded ? 'chevron' : 'down', 14)}${text}</button>` : '';
    const title = getBoard().gates
      ? `${fold('sb-icon', '')}<button type="button" class="sb-btn sb-quiet sb-gate-title" data-sb-action="rename-gate" data-sb-value="${esc(stage)}" title="Rename ${esc(details.label)}">${esc(details.label)}</button>`
      : fold('sb-fold-title', esc(details.label)) || `<span class="sb-phase-label">${esc(details.label)}</span>`;
    const inbox = [
      ['blender', 'Blender', blenderSends(stage).length],
      ['captures', 'Unreal', captures(stage).length],
      ['plans', 'Plans', plans(stage).filter(job => ['waiting', 'applying', 'failed', 'stopped', 'partial'].includes(planState(job))).length],
    ].map(([kind, label, count]) => count ? button(`overview-${kind}`, `${label} · ${count}`, '', { compact: true, value: stage, css: 'sb-overview-work' }) : '').join('');
    const order = [...getLayout().keys()];
    const above = order[order.indexOf(stage) - 1];
    const movable = getBoard().gates?.length > 1 && !(above === undefined && gates.startsWithConcept(getBoard()));
    const crease = `<div class="sb-divider">${above ? fieldLine(above) : ''}<div class="sb-phase-heading">${movable ? `<span class="sb-gate-grip" data-gate-grip="${esc(stage)}" title="Drag to move ${esc(details.label)}">${title}</span>` : title}${getBoard().gates?.find(g=>g.id===stage)?.locked ? button('gate-lock','Unlock '+details.label,'lock',{value:stage,iconOnly:true,css:'sb-quiet'}) : ''}${getBoard().gates ? button('gate-add','Add gate','plus',{css:'sb-quiet',iconOnly:true,value:stage,title:'Insert a gate below'}) : ''}${movable ? button('remove-gate','Remove '+details.label,'close',{css:'sb-quiet',iconOnly:true,value:stage}) : ''}${inbox}${status ? `<span class="sb-step-status${status === 'Needs review' ? ' is-stale' : ''}">${status}</span>` : ''}${folded ? `<span class="sb-fold-caption">${esc(accepted.snapshot.caption)}</span>` : ''}</div>${folded ? '' : footerMarkup(stage)}</div>`;
    return `<section class="sb-work${folded ? ' is-folded' : ''}" data-sb-section="${stage}" data-sheet-height="${layout.bottom - layout.top}" aria-label="${esc(details.label)}" style="top:${layout.top}px;--sb-content-top:${layout.y - layout.top}px">
      <div class="sb-phase-chrome">${crease}${folded ? '' : `<div class="sb-framehead"><div class="sb-actions">${reference}${blenderButton(stage)}${captureButton(stage)}${applyButton(stage)}${source.approvals?.length || canStart(stage) ? button('stage-settings', 'Stage settings', 'dots', { css: 'sb-quiet', iconOnly: true }) : ''}${details.action === 'review' && ref && isMesh(ref.revision) ? button('use-model','Use model','cube',{compact:true}) : ''}
      ${canStart(stage) ? '' : button('agent', 'Ask agent', 'sparkle', { compact: true, css: 'sb-quiet' })}${button('upload', details.add, 'upload', { compact: true })}</div></div>${emptyMarkup(stage)}`}</div>
      ${folded ? '' : `<div class="sb-phase-content">${lanes(source)}${shapesMarkup({...source, cards: visibleCards(source)}, stage, {selectedLink: selectedLink?.stage === stage ? selectedLink.id : undefined})}${visibleCards(source).map(card => cardMarkup(card, stage)).join('')}</div>`}</section>`;
  }

  // The dotted line under a field. Dragging it makes that field taller or shorter.
  const fieldLine = (stage) => getLayout().get(stage).folded ? '' :
    `<span class="sb-field-line" data-field-line="${esc(stage)}" title="Drag to resize ${esc(detailsFor(stage).label)}"></span>`;

  function blenderButton(stage) {
    const count = blenderSends(stage).length;
    return count ? button('blender-sends', `From Blender · ${count}`, 'upload', { compact: true, value: stage, title: 'Drafts and cameras sent from Blender. Nothing is added until you choose Add.' }) : '';
  }

  function captureButton(stage) {
    const list = captures(stage);
    const counts = ['ready', 'failed', 'waiting'].map(state => {
      const count = list.filter(entry => entry.state === state).length;
      return count ? `${count} ${state}` : '';
    }).filter(Boolean).join(' · ');
    const request = stage === 'game' ? button('capture-request', 'Capture in Unreal', 'camera', { compact: true, value: stage, title: 'Ask Unreal for a capture of a board camera' }) : '';
    return `${list.length ? button('captures', `Unreal · ${counts}`, 'camera', { compact: true, value: stage, title: 'Captures requested from Unreal. Nothing is added until you choose Add.' }) : ''}${request}`;
  }

  function applyButton(stage) {
    const list = plans(stage);
    if (!list.length && !reviewSteps(getBoard(), [stage]).length) return '';
    const waiting = list.filter((job) => ['waiting', 'applying'].includes(planState(job))).length;
    return button('apply', waiting ? `Stage changes · ${waiting} waiting` : 'Stage changes', 'check', { compact: true, value: stage, css: waiting ? '' : 'sb-quiet',
      title: 'Stage saved 3D reviews to apply in Blender or Unreal, and see what was applied' });
  }

  function emptyMarkup(stage) {
    if (getBoard().frames[stage].cards.length) return '';
    if (stage === 'review') return `<div class="sb-dropzone"><div class="sb-empty"><div class="sb-empty-icon">${icon('check', 23)}</div><h2>Review draft handoff</h2><p>Inspect the saved decisions and export the review manifest.</p>${button('review', 'Open review', 'arrow', { css: 'sb-primary' })}</div></div>`;
    if (canStart(stage)) return stepMarkup(stage);
    const title = detailsFor(stage).empty;
    const copy = stage === 'concept' ? 'Drop a library asset or attach a local image to start exploring.' : 'Drop a file or select a draft from the library.';
    return `<div class="sb-dropzone"><div class="sb-empty"><div class="sb-empty-icon">${icon(stage === 'concept' ? 'image' : 'cube', 23)}</div><h2>${esc(title)}</h2><p>${esc(copy)}</p><div class="sb-inline">${button('upload', detailsFor(stage).add, 'upload', { css: 'sb-primary' })}${button('agent', 'Ask agent', 'sparkle')}</div></div></div>`;
  }

  function stepMarkup(stage) {
    const runs = shownRuns(stage), run = runs.find(run => !run.error) || runs[0];
    const label = inline(detailsFor(stage).label);
    const verb = detailsFor(stage).verb || 'Make';
    const wait = cannotStart(stage);
    if (run && !run.error) {
      const active = runs.filter(run => !run.error).length, several = active > 1;
      const by = several ? ` · ${active} runs` : run.agentName ? ` · ${run.agentName}` : '';
      return `<div class="sb-dropzone is-step has-run"><div class="sb-empty is-row"><h2 role="status">${verb === 'Check' ? 'Checking' : 'Making'} ${esc(label)}${esc(by)}</h2><div class="sb-inline">${several ? '' : button('watch-step', 'Watch', 'list', { value: run.job, css: 'sb-primary' }) + button('cancel-step', 'Stop', 'close', { value: run.job })}${
        wait || getBoard().flow || run.chat ? '' : button('open-step', 'Make another', 'sparkle', { value: stage })}</div></div></div>`;
    }
    const copy = run ? run.error : wait ? `${wait}. You can add your own file or ask an agent that has its own tools.` : getConnectLabel() ? 'An agent makes this step. Connect one first.' : 'Uses the selected inputs, shared notes and arrows.';
    return `<div class="sb-dropzone is-step${run ? ' has-run' : ''}"><div class="sb-empty"><div class="sb-empty-icon">${icon('sparkle', 23)}</div><h2>${run ? `The ${esc(label)} job stopped` : `${verb} the ${esc(label)}`}</h2><p>${esc(copy)}</p>${getBoard().gates ? '' : buildChoice(stage)}<div class="sb-inline">${
      wait ? button('upload', 'Use my own file', 'upload', { css: 'sb-primary' }) + button('agent', 'Ask agent', 'sparkle')
      : (run && (run.rerun || !getConnectLabel()) ? button('retry-step', 'Retry', 'sparkle', { css: 'sb-primary', value: run.job }) : startButton(stage, `${verb} ${label}`)) + button('upload', 'Use my own file', 'upload', { css: 'sb-quiet' })}</div></div></div>`;
  }

  function footerMarkup(stage) {
    const {listMode} = getState();
    const target = getBoard();
    const source = target.frames[stage];
    const chosen = source.cards.find(card => card.id === source.pick);
    const revision = activeRevision(chosen);
    const chosenIds = getSelection(stage);
    const next = stageKeys(target)[stageKeys(target).indexOf(stage) + 1];
    const selected = source.cards.filter(card => chosenIds.has(card.id));
    const newPick = selected.length === 1 && selected[0].kind !== 'note' && selected[0].id !== source.pick ? selected[0] : null;
    const count = source.cards.filter(card => card.kind !== 'note').length;
    const noun = stage === 'concept' ? 'concept' : 'draft';
    const label = runsStep(next) && !stepEmpty(next) ? `Approve & open ${detailsFor(next).label.toLowerCase()}`
      : stage === 'concept' && next === 'whitebox' ? 'Open whitebox'
      : runsStep(next) ? `Approve & generate ${detailsFor(next).label.toLowerCase()}` : detailsFor(stage).accept;
    const approved = activeApproval(source);
    const current = approved && !stale(approved) && approved.revisionId === revision?.id && approved.cardId === source.pick &&
      !gates.needsPerson(target.gates?.find(gate => gate.id === stage), approved);
    const olderPinned = approved && !current;
    const hasMissing = !!revision && detailsFor(stage).checks.some((check) => !source.evidence[revision.id]?.[check]);
    let progress = stage === 'review' ? button('review', 'Open review', 'arrow', { css: 'sb-primary' }) : '';
    if (target.gates && count && stage !== 'review') {
      const queued = target.flow?.path[0] === stage;
      progress = revision && (!current || queued)
        ? button('approval',queued ? 'Approve & continue' : detailsFor(stage).accept,'check',{css:'sb-primary'})
        : current ? `<span class="sb-chip sb-mint">${esc(approvedLabel(approved))}</span>` : '<span class="sb-progress-reason">Choose a card to continue.</span>';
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
    // Alternate makes the next version here. A manual lane is still on Ctrl or Cmd + D.
    const alternate = target.gates && canStart(stage) && !cannotStart(stage) && (selected.length === 1 || (!selected.length && revision && !newPick));
    if (!listMode && stage !== 'review' && !alternate && selected.some(card => card.kind !== 'note')) tools.push(button('alternative','Alternative','branch',{...compact, title:'Create a tracked alternative (Ctrl or Cmd + D)'}));
    else if (!listMode && stage !== 'review' && !alternate && !selected.length && count) tools.push(button('alternative','Alternative layout','branch',{...compact, title:'Branch this phase into an alternative layout'}));
    if (selected.length > 1 && selected.every(card => card.kind !== 'note')) tools.push(button('compare','Compare','compare',compact));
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
    else if (activeRevision(single || chosen)?.assessment?.passed === false)
      tools.push(`<span class="sb-stat sb-warning" title="${esc(activeRevision(single || chosen).assessment.summary)}">Independent review failed</span>`);
    const blocked = stage !== 'review' && count && !newPick && earlierBlocker(stage);
    if (blocked) progress = button('stage',`Review ${detailsFor(blocked).label}`,'history',{value:blocked,css:'sb-warning'});
    if (target.parent && parentRevision(target.parent)?.id !== target.parent.revisionId) {
      progress = button('review-parent','Review parent reference','history',{css:'sb-warning'});
    }
    let openStep = '';
    // The server refuses another job here while a chat works on this gate.
    const chat = shownRuns(stage).some(run => run.chat);
    if (!chat && canStart(stage) && !cannotStart(stage) && !count && source.cards.length) {
      // Notes remain on the canvas after removing the last draft.
      progress = startButton(stage, `${detailsFor(stage).verb || 'Make'} ${inline(detailsFor(stage).label)}`);
    }
    if (!chat && target.gates && count && !source.pick && !selected.length && canStart(stage) && !cannotStart(stage) &&
        !source.cards.some(card => card.kind !== 'note' && fitsPath(target, stage, card))) {
      progress = openStep = startButton(stage, `${detailsFor(stage).verb || 'Make'} ${inline(detailsFor(stage).label)}`, { title: 'This path has none yet' });
    }
    if (canStart(stage) && count) {
      const active = shownRuns(stage).filter(run => !run.error), run = active[0] || source.run;
      const change = !chat && revision && !newPick && selected.length < 2 && !cannotStart(stage) && !(target.flow && active.length)
        ? !target.gates ? button('revise-step', 'Revise', 'pen', { value: stage, title: 'Change this draft and keep your edits' })
          : getConnectLabel() ? button('connect-agent', getConnectLabel(), 'branch')
          : button('revise-step', 'Alternate', 'branch', { value: stage, title: 'Make another version next to this one' }) : '';
      if (active.length > 1) progress = `<span class="sb-stat" role="status"><i class="sb-spinner" aria-hidden="true"></i>Making ${active.length} versions</span>${change || openStep}`;
      else if (active.length) progress = `<span class="sb-stat" role="status"><i class="sb-spinner" aria-hidden="true"></i>Making ${run.card ? (target.gates ? 'an alternate' : 'a revision') : 'another take'}${run.agentName ? `<span class="sb-run-agent"> · ${esc(run.agentName)}</span>` : ''}</span><span class="sb-stat sb-live-line" data-sb-live="${esc(run.job)}">${liveMarkup(run)}</span>${button('cancel-step', 'Stop', 'close', { css: 'sb-quiet', value: run.job })}${change || openStep}`;
      else if (change) progress = `${run ? `<span class="sb-progress-reason" title="${esc(run.error)}">${esc(run.error)}</span>${button('retry-step', 'Retry', 'sparkle', { value: run.job })}` : ''}${change}${progress}`;
      const again = !active.length && !run?.rerun && !target.flow && rerunCard(stage);
      if (again) progress = `${button('run-again', 'Run again', 'redo', { value: stage, title: `Run the saved script of ${again.caption} on the new model. Uses no agent and no tokens. The script runs on this computer with your account’s permissions.` })}${progress}`;
    }
    return `<footer class="sb-footer"><div class="sb-actions"><span class="sb-stat">${selected.length ? selected.length+' selected' : count+' '+noun+(count === 1 ? '' : 's')}</span>${tools.join('')}</div><div class="sb-actions sb-progress">${progress}</div></footer>`;
  }

  function linkedBoards(card,stage) {
    const children = getData().boards.filter(b=>b.parent?.boardId===getBoard().id && b.parent.stage===stage && b.parent.cardId===card.id);
    return children.map(child=>{
      const gate = child.gates?.at(-1)?.id || child.stage;
      const result = gates.output(child,gate);
      const status = child.parent.revisionId !== card.revisionId ? 'Source changed' :
        child.flow ? 'In progress' : result ? 'Result ready' : 'Draft';
      const source = card.revisions.findIndex(r=>r.id===child.parent.revisionId)+1;
      const label = child.title+' · '+(gates.modesLabel(child) || 'Board')+' · v'+source+' · '+status;
      return button('open-board',label,'arrow',{value:child.id,css:'sb-quiet'});
    }).join('');
  }

  function cardMarkup(card, stage) {
    const source = getBoard().frames[stage];
    const chosen = source.pick === card.id;
    const selected = getSelection(stage).has(card.id);
    const accepted = decisionFor(getBoard(), stage, card.id);
    const approved = accepted?.cardId === card.id && accepted.revisionId === card.revisionId;
    // With gates every card keeps its approval, but only one of them is the gate's own.
    const current = approved && accepted.id === source.approvalId;
    const revision = liveRevision(activeRevision(card));
    const online = !revision?.asset?.offline;
    const archived = revision?.asset?.archived;
    const css = `sb-card${selected ? ' is-selected' : ''}${chosen ? ' is-picked' : ''}${current ? ' is-approved' : ''}${branchOf(source, card) ? ' is-alternative' : ''}${getBoard().gates && offPath(getBoard(), stage, card) ? ' is-off-path' : ''}`;
    const resize = selected && getSelection(stage).size === 1 ?
      ['nw','ne','se','sw'].map(dir => `<span data-resize="${dir}" class="sb-resize" title="Drag to resize · Shift keeps proportions"></span>`).join('') : '';
    const open = `<article class="${css}${card.kind === 'note' ? ' sb-note' : ''}" style="${position(card)}${card.kind === 'note' ? ';height:'+Number(card.h || 150)+'px' : ''}" data-sb-card="${esc(card.id)}" tabindex="0" aria-label="${esc(card.caption)}${chosen ? ', preferred' : ''}${approved ? (stale(accepted) ? ', needs review' : current ? ', ' + approvedLabel(accepted).toLowerCase() : ', approved earlier') : ''}">`;
    if (card.kind === 'note') {
      return `${open}<span class="sb-note-kicker">${esc(card.caption || 'Note')}</span><textarea class="sb-note-body" aria-label="Note text" placeholder="Write a note…" maxlength="1200" tabindex="-1">${esc(card.text || '')}</textarea>${card.pin ? `<span class="sb-pin">${icon('pin', 12)}${esc(source.cards.find(item => item.id === card.pin.cardId)?.caption || 'Pinned revision')}${card.pin.from ? ` · from v${Number(card.pin.from.version) || '?'} of the source` : ''}</span>` : ''}${resize}${arrowHandle}</article>`;
    }
    const run = shownRuns(stage).find(run => run.card === card.id);
    const activity = !run ? '' : run.error
      ? `<div class="sb-revising is-error" role="alert" title="${esc(run.error)}"><strong>${getBoard().gates ? 'Alternate' : 'Revision'} failed</strong><span>${esc(run.error)}</span></div>`
      : `<div class="sb-revising" role="status" aria-label="${getBoard().gates ? 'Making an alternate' : 'Revising'}"><i class="sb-spinner" aria-hidden="true"></i></div>`;
    const engineNote = getBoard().gates && ['integration','anim_integration','vfx_integration','in_game','optimization','collision'].includes(detailsFor(stage).kind) && !revision.unreal
      ? '<span class="sb-chip sb-amber">Not checked in Unreal</span>' : '';
    const missing = gates.missingParts(getBoard(), revision, source);
    const missingNote = missing.length ? `<span class="sb-chip sb-amber sb-missing" title="${esc(`In the model this was made from, but missing or renamed here: ${missing.join(', ')}`)}">${missing.length > 1 ? `${missing.length} parts missing` : `Missing: ${esc(missing[0])}`}</span>` : '';
    const chip = approved ? (stale(accepted) ? '<span class="sb-chip sb-amber">Needs review</span>' : current ? `<span class="sb-chip sb-mint" title="${esc(approvedLabel(accepted))}">${accepted.by ? 'Approved by agent' : 'Approved'}</span>` : '<span class="sb-chip">Approved earlier</span>') : chosen ? '<span class="sb-chip sb-mint">Pick</span>' : '<span></span>';
    return `${open}${preview(revision, { label: card.caption, height: Number(card.h) || 155 })}${activity}<div class="sb-overlays">${chip}${engineNote}${!online ? '<span class="sb-chip">Offline</span>' : archived ? '<span class="sb-chip">Archived</span>' : revision?.earlier ? '<span class="sb-chip sb-amber">Earlier brief</span>' : modelURL(revision) ? `${moves(revision) ? `<button type="button" class="sb-chip sb-3d" data-sb-action="play-card" data-sb-value="${esc(card.id)}" title="Play the movement, or bend the bones of a rig, on this card">Play</button>` : ''}<button type="button" class="sb-chip sb-3d" data-sb-action="focus3d" data-sb-value="${esc(card.id)}" title="Inspect parts in 3D Focus">3D · Parts</button>` : ''}${missingNote}</div><div class="sb-caption">
      ${branchOf(source, card) ? `<span class="sb-option is-branch" title="${esc(laneLabel(source, card))}">${esc(branchOf(source, card).letter)}</span>` : card.option ? `<span class="sb-option">${esc(card.option)}</span>` : ''}<div><span class="sb-card-name">${esc(card.caption)}</span><span class="sb-card-type">${esc(revision?.kind || 'Draft')}${card.revisions.length > 1 ? ` · v${card.revisions.findIndex(r => r.id === revision.id) + 1}` : ''}</span></div></div>${promptSticker(card, revision)}${resize}${arrowHandle}</article>`;
  }

  function promptSticker(card, revision) {
    const { request: text, messages = [] } = getJob(originatingJob(card, revision)) || {};
    if (!text) return '';
    // What the person asked for comes first. The gate's own prompt is the same on every version.
    const [standard, change] = text.split(/\n\n(?=Change this: )/);
    const asked = [change, ...messages.map(message => `Sent while it worked: ${message}`)].filter(Boolean);
    const toggle = `<button type="button" data-sb-action="toggle-prompt" data-sb-value="${esc(card.id)}" aria-expanded="${!!card.promptOpen}" title="${card.promptOpen ? 'Fold the prompt away' : 'Show the prompt behind this version'}">Prompt${card.promptOpen ? icon('close', 13) : ''}</button>`;
    return `<aside class="sb-prompt${card.promptOpen ? ' is-open' : ''}">${toggle}${card.promptOpen ? `<div class="sb-prompt-text" tabindex="0" aria-label="Prompt for ${esc(card.caption)}">${asked.length ? `<strong>${esc(asked.join('\n\n'))}</strong>` : ''}${esc(standard)}</div>` : ''}</aside>`;
  }

  function listMarkup(stage) {
    const source = getBoard().frames[stage];
    return `<div class="sb-list"><div>${source.cards.map((card) => `<button type="button" class="sb-list-row${getSelection(stage).has(card.id) ? ' is-selected' : ''}" data-sb-action="select-list" data-sb-value="${esc(card.id)}">${preview(activeRevision(card), { fallback: card.kind === 'note' ? 'Note' : undefined })}<span class="sb-list-title"><strong>${esc(card.caption)}</strong><span class="sb-card-type">${esc(card.kind === 'note' ? card.text : activeRevision(card)?.kind || 'Draft')}</span></span>${source.pick === card.id ? '<span class="sb-chip sb-mint">Pick</span>' : ''}</button>`).join('')}</div></div>`;
  }

  function zoomMarkup() {
    const {hand, listMode} = getState();
    return `<div class="sb-nav" aria-label="Canvas view">${button('hand', 'Hand tool', 'hand', { css: 'sb-quiet', iconOnly: true, pressed: hand })}<span class="sb-separator"></span>${button('zoom-out', 'Zoom out', 'minus', { css: 'sb-quiet', iconOnly: true })}<span class="sb-zoom">100%</span>${button('zoom-in', 'Zoom in', 'plus', { css: 'sb-quiet', iconOnly: true })}${button('fit', 'Fit to view', 'expand', { css: 'sb-quiet', iconOnly: true })}<span class="sb-separator"></span>${button('fit-all', 'Fit all', '', {css:'sb-quiet'})}${button('list', 'List view', 'list', { css: 'sb-quiet', iconOnly: true, pressed: listMode })}</div>`;
  }

  // gate -> {y, cards, groups} for the cards on screen.
  function openStages(changedCards) {
    const stages = new Map();
    for (const [stage, layout] of getLayout()) {
      if (layout.folded) continue;
      const source = getBoard().frames[stage];
      const cards = visibleCards({...source, cards: stage === getBoard().stage && changedCards ? changedCards : source.cards});
      stages.set(stage, { y: layout.y, cards, groups:source.groups });
    }
    return stages;
  }

  function boardLinks(changedCards) {
    const {selectedLink} = getState();
    const stages = openStages(changedCards);
    return phaseLinksMarkup(getBoard().links, stages, selectedLink?.stage === null ? selectedLink.id : undefined, getBoard().gates && stringsMarkup(getBoard(), stages));
  }

  function overviewMarkup() {
    const target = getBoard();
    const cards = historyMarkup({board:target, stages:stageKeys(target),
      labels:labelsFor(target),
      locked, stale, preview, esc});
    const children = getData().boards.filter((item) => item.parent?.boardId === target.id);
    return `<section class="sb-overview"><div class="sb-overview-header"><div><h1><button type="button" class="sb-title-button" data-sb-action="rename-board" title="Rename storyboard">${esc(target.title)}</button></h1><p>${esc(gates.modesLabel(target) || RECIPES[target.recipe]?.label || 'Storyboard')}</p></div><div class="sb-inline">${button('fork','Duplicate branch','branch')}${button('stage', 'Open current stage', 'arrow', { css: 'sb-primary', value: target.stage })}</div></div>${cards}<div class="sb-brief"><div class="sb-inline"><strong>Board brief</strong>${button('brief', 'Edit brief', '', { css: 'sb-quiet' })}</div><p>${esc(target.brief || 'Add references, requirements and constraints for this board.')}</p></div>${children.length ? `<div class="sb-related"><strong>Child storyboards</strong><div class="sb-inline">${children.map((child) => button('open-board', child.title, 'arrow', { value: child.id })).join('')}</div></div>` : ''}${target.parent ? `<div class="sb-related"><strong>Parent storyboard</strong><div class="sb-inline">${button('open-board', getData().boards.find((b) => b.id === target.parent.boardId)?.title || 'Open parent', 'arrow', { value: target.parent.boardId })}</div></div>` : ''}</section>`;
  }

  return { menuBar, canvasMarkup, overviewMarkup, openStages, boardLinks };
}
