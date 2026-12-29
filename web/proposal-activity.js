// Only the player's request, public progress, and the reply belong in this panel.
import {esc} from './board-elements.js';

const $=id=>document.getElementById(id);
const panel=$('pcActivity'), toggle=$('pcActivityToggle'), feed=$('pcActivityFeed');
const labels={queued:'Queued',sending:'Working',sent:'Finished',failed:'Failed',unavailable:'Unavailable',
  desktop_wait:'Waiting for Desktop',desktop_sent:'Sent to Desktop',
  waiting:'Waiting for test',implementing:'Applying',unapplied:'Not applied',applied:'Applied',
  cancelled:'Cancelled',unconfirmed:'Unconfirmed',blocked:'Test blocked',ready:'Ready to test',idle:'Linked',unlinked:'Unlinked'};
let board, timer, feedKey, events=[], request=0;

export const implementation=c=>['accept','request_apply'].includes(c.delivery?.action);
export function outcome(c) {
  const state=c.delivery?.state;
  if (c.state==='applied' && (c.report?.revision || 0)>=(c.delivery?.revision || 0)) return 'applied';
  if (c.needs_approval && c.test?.state==='ready' && c.delivery?.action!=='comment') return 'ready';
  if (implementation(c)) {
    if (c.state!=='accepted') return 'cancelled';
    if (state==='sending') return 'implementing';
    if (state==='sent') return 'unapplied';
    return state;
  }
  if (state==='sending' || state==='queued') return state;
  if (c.test?.state==='ready' && c.delivery?.action!=='comment') return 'ready';
  if (state==='sent' && c.delivery?.action!=='comment' && c.test?.state==='requested' && !c.move) return 'blocked';
  return state || (c.recipient?'idle':'unlinked');
}
export function reply(c) {
  return c.comments.findLast(m=>m.actor!=='player' && m.revision>=(c.delivery?.revision || 0))?.note;
}
function clock(date) {
  const t=new Date(date);
  return Number.isNaN(+t)?'':t.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
}
function duration(start,end) {
  const seconds=Math.round((end-start)/1000);
  if (!Number.isFinite(seconds) || seconds<0) return '';
  return seconds<60 ? seconds+'s' : Math.floor(seconds/60)+'m '+seconds%60+'s';
}
function ordered(g) {
  const score=c=>['sending','implementing','queued','desktop_wait'].includes(outcome(c)) ? Infinity : c.delivery?.revision || 0;
  return [...g.options].sort((a,b)=>score(b)-score(a));
}
function render() {
  if (panel.hidden || !board) return;
  const html=ordered(board).map(c=>{
    const state=outcome(c);
    const rev=c.delivery?.revision;
    const start=rev && board.history.find(e=>e.revision===rev && e.card===c.id);
    const lines=events.filter(e=>e.revision===rev);
    const response=reply(c);
    const live=['queued','sending','implementing'].includes(state);
    const milestones={ready:'Playable test ready',applied:'Application reported',restored:'Restoration reported',comment:'Agent replied'};
    const replies=board.history.filter(e=>e.card===c.id && e.revision>rev && e.actor!=='player' && milestones[e.action]);
    const timeline=lines.map(e=>({...e,at:e.at*1000}));
    // Older Desktop receipts only stored the display text.
    const delivered=timeline.find(e=>e.kind==='delivery' || (e.kind==='state' && e.text==='Delivered to the Claude Desktop listener'));
    const timings=[];
    const timing=(label,from,to)=>{
      const value=duration(from,to);
      if (value) timings.push(`<small>${label} · ${value}</small>`);
    };
    if (delivered) timing('Delivery time',Date.parse(start?.at),delivered.at);
    const first=replies.find(e=>!delivered || Date.parse(e.at)>=Math.floor(delivered.at/1000)*1000);
    if (first && (delivered || c.recipient!=='Claude Desktop'))
      timing('Response time',delivered ? Math.floor(delivered.at/1000)*1000 : Date.parse(start?.at),Date.parse(first.at));
    else if (live || state==='desktop_wait') timing('Elapsed',Date.parse(start?.at),Date.now());
    else if (!delivered && timeline[0]?.kind==='state') timing('Elapsed',Date.parse(start?.at),timeline[0].at);
    for (const e of replies) timeline.push({at:Date.parse(e.at),kind:'message',text:milestones[e.action]});
    timeline.sort((a,b)=>b.at-a.at);
    const summary=state==='applied'?c.report?.note:state==='ready'?c.test.note:response || ({
      waiting:'Approve the build after testing.',
      desktop_wait:'Open the original Code chat. If it was already open, run /hoard-watch there once. Hoard will deliver this request automatically.',
      desktop_sent:'Follow the work and review permissions in the original Claude Desktop chat.',
      implementing:'Checking the accepted version…',
      unapplied:'The agent finished without reporting a verified change.',
      blocked:'The turn ended without a playable test. Check the original chat for details.',
      failed:'The agent could not finish this request. Your feedback is saved.',
      unconfirmed:'The session ended before completion could be confirmed.',
      unavailable:'The original agent is unavailable. Your feedback is saved.',
      idle:'Notes, tests and accepted choices wake this chat.',unlinked:'No posting chat linked.',
      queued:'Waiting for the chat to be available.',sending:'Waiting for an update…'
    })[state];
    const requestLabel=implementation(c)?'Implementation requested':start?.action==='test'?'Test requested':
      ['cancel','reject','reopen'].includes(start?.action)?'Restoration requested':'Note sent';
    const entry=(date,kind,text)=>`<li class="pc-step ${esc(kind)}"><time>${clock(date)}</time><span>${esc(text)}</span></li>`;
    return `<section class="pc-run">
      <h3>${esc(c.title)}</h3>
      <div class="pc-row"><strong>${esc(c.recipient || 'Hoard')}</strong>
        <span class="pc-state ${state}">${labels[state]}</span></div>
      ${timings.join(' ')}
      ${summary && !(live && lines.length)?`<p>${esc(summary)}</p>`:''}
      ${state==='unapplied' && c.recipient==='Claude' && !board.request ?
        `<button data-do="continueApply" data-option="${esc(c.id)}">Continue in Claude Code ↗</button>
         <p>Resume this request in a terminal to review permissions.</p>`:''}
      ${start?`<ol>${timeline.map(e=>entry(e.at,e.kind,e.text)).join('')}${entry(start.at,'request',requestLabel)}</ol>`:''}
      ${c.recipient?`<button data-do="chat" data-option="${esc(c.id)}">Open ${c.recipient==='Claude'?'Claude Code':esc(c.recipient)} chat ↗</button>`:''}
    </section>`;
  }).join('');
  if (html!==feedKey) {
    feedKey=html;
    const top=feed.scrollTop;
    feed.innerHTML=html;
    feed.scrollTop=top;
  }
}
async function refresh() {
  clearTimeout(timer);
  if (!board || panel.hidden) return;
  const token=++request;
  try {
    const res=await fetch('/api/proposals/activity?name='+encodeURIComponent(board.name));
    if (!res.ok) throw new Error();
    const rows=await res.json();
    if (token!==request) return;
    events=rows;
    render();
  } catch {
    if (token===request && !events.length) render();
  }
  if (token===request && !panel.hidden && board?.options.some(c=>['queued','sending','implementing','desktop_wait'].includes(outcome(c))))
    timer=setTimeout(refresh,1200);
}
export function showActivity(show) {
  panel.hidden=!board || !show;
  $('prop').classList.toggle('pc-watching',!panel.hidden);
  toggle.setAttribute('aria-expanded',String(!panel.hidden));
  clearTimeout(timer);
  ++request;
  if (!panel.hidden) {
    render();
    refresh();
  }
}
export function updateActivity(g) {
  if (board?.name!==g?.name) {
    showActivity(false);
    events=[];
    feedKey=null;
    feed.replaceChildren();
  }
  board=g;
  toggle.hidden=!board;
  if (!g) return;
  const current=ordered(g)[0];
  const state=current && outcome(current);
  toggle.textContent='Agent activity'+(current?.delivery?' · '+labels[state]:'');
  toggle.dataset.state=state;
  if (!panel.hidden) {render(); refresh();}
}
export async function openChat(card, continueApply=false) {
  const res=await fetch('/api/proposals/chat',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:board.name,card,continueRevision:continueApply?board.revision:undefined})});
  if (!res.ok) throw new Error((await res.json()).error || 'Could not open the original chat.');
}
