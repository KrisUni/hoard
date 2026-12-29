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
  if (implementation(c)) {
    if (c.state==='applied') return 'applied';
    if (c.state!=='accepted') return 'cancelled';
    if (state==='sending') return 'implementing';
    if (state==='sent') return 'unapplied';
    return state;
  }
  if (state==='sending' || state==='queued') return state;
  if (c.test?.state==='ready') return 'ready';
  if (state==='sent' && c.test?.state==='requested' && !c.move) return 'blocked';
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
  const seconds=Math.round((end-Date.parse(start))/1000);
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
    const start=board.history.find(e=>e.revision===rev && e.card===c.id);
    const lines=events.filter(e=>e.revision===rev);
    const response=reply(c);
    const live=['queued','sending','implementing'].includes(state);
    const replyTime=c.comments.findLast(m=>m.actor!=='player' && m.revision>=rev)?.at;
    const end=live ? Date.now() : lines[0]?.kind==='state' ? lines[0].at*1000 : Date.parse(replyTime);
    const elapsed=start && duration(start.at,end);
    const summary=state==='applied'?c.report?.note:state==='ready'?c.test.note:response || ({
      waiting:'Implementation waits until the test is ready or cancelled.',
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
    const requestLabel=implementation(c)?'Implementation requested':start?.action==='test'?'Test requested':'Note sent';
    const entry=(date,kind,text)=>`<li class="pc-step ${esc(kind)}"><time>${clock(date)}</time><span>${esc(text)}</span></li>`;
    return `<section class="pc-run">
      <h3>${esc(c.title)}</h3>
      <div class="pc-row"><strong>${esc(c.recipient || 'Hoard')}</strong>
        <span class="pc-state ${state}">${labels[state]}</span></div>
      ${elapsed?`<small>${live?'Elapsed':'Response time'} · ${elapsed}</small>`:''}
      ${summary && !(live && lines.length)?`<p>${esc(summary)}</p>`:''}
      ${state==='unapplied' && c.recipient==='Claude' && !board.request ?
        `<button data-do="continueApply" data-option="${esc(c.id)}">Continue in Claude Code ↗</button>
         <p>Resume this request in a terminal to review permissions.</p>`:''}
      ${start?`<ol>${lines.map(e=>entry(e.at*1000,e.kind,e.text)).join('')}${entry(start.at,'request',requestLabel)}</ol>`:''}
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
  if (token===request && !panel.hidden && board?.options.some(c=>['queued','sending','implementing'].includes(outcome(c))))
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
