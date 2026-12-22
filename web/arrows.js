// Pointer capture directs move events to the viewport. Hit-test beneath the
// pointer instead, including when a distant phase scrolls into view.
export function arrowObject(node) {
  return node?.closest?.('[data-sb-card], [data-sb-frame]');
}

export function endpoint(node) {
  const stage=node?.closest('[data-sb-section]')?.dataset.sbSection;
  return stage ? {stage,cardId:node.dataset.sbCard || node.dataset.sbFrame} : null;
}

function border(rect, point) {
  const x=rect.left+rect.width/2, y=rect.top+rect.height/2;
  const dx=point.x-x, dy=point.y-y;
  const t=1/Math.max(1e-6, Math.abs(dx)/(rect.width/2), Math.abs(dy)/(rect.height/2));
  return {x:x+dx*t, y:y+dy*t};
}

// How fast to scroll, from -1 to 1, with the pointer at n along a side of this size.
export function edgeSpeed(n,size) {
  const band=Math.min(48,size*.12);
  return Math.max(-1,Math.min(1,(n<band ? n-band : n>size-band ? n-size+band : 0)/band));
}

export function startArrow(area, source, pan) {
  const layer=document.createElement('div');
  layer.className='sb-arrow-preview';
  layer.setAttribute('aria-hidden','true');
  layer.innerHTML='<svg><path/><polygon/></svg>';
  area.append(layer);
  area.classList.add('is-linking');
  source.classList.add('is-arrow-start');
  const line=layer.querySelector('path'), tip=layer.querySelector('polygon');
  let hit, point, raf, last, closed=false;

  function paint() {
    const rect=area.getBoundingClientRect();
    const underneath=arrowObject(document.elementFromPoint?.(point.x,point.y));
    const target=underneath && underneath!==source && area.contains(underneath) ? underneath : null;
    if (target!==hit) {
      hit?.classList.remove('is-arrow-end');
      hit=target;
      hit?.classList.add('is-arrow-end');
    }
    const a=source.getBoundingClientRect();
    const end=hit ? border(hit.getBoundingClientRect(),{x:a.left+a.width/2,y:a.top+a.height/2}) : point;
    const start=border(a,end);
    const dx=end.x-start.x,dy=end.y-start.y;
    const x=start.x-rect.left,y=start.y-rect.top;
    line.setAttribute('d',`M${x} ${y} l${dx} ${dy}`);
    tip.setAttribute('points','0,0 -13,-6 -10,0 -13,6');
    tip.setAttribute('transform',`translate(${x+dx} ${y+dy}) rotate(${Math.atan2(dy,dx)*180/Math.PI})`);
    layer.classList.toggle('has-target',!!hit);
  }

  function scroll(time) {
    raf=null;
    if (closed || !area.isConnected) return;
    const rect=area.getBoundingClientRect();
    const dx=edgeSpeed(point.x-rect.left,rect.width);
    const dy=edgeSpeed(point.y-rect.top,rect.height);
    if (!dx && !dy) return;
    const step=Math.min(32,Math.max(0,time-(last ?? time-16)))*.85;
    last=time;
    if (pan(dx*step,dy*step)) {
      paint();
      raf=requestAnimationFrame(scroll);
    }
  }

  return {
    move(event) {
      point={x:event.clientX,y:event.clientY};
      paint();
      if (raf==null) raf=requestAnimationFrame(scroll);
    },
    refresh() { if (point) paint(); },
    finish(event) {
      closed=true;
      if (raf!=null) cancelAnimationFrame(raf);
      if (event) {
        point={x:event.clientX,y:event.clientY};
        paint();
      }
      hit?.classList.remove('is-arrow-end');
      source.classList.remove('is-arrow-start');
      area.classList.remove('is-linking');
      layer.remove();
      return event && endpoint(hit);
    },
  };
}
