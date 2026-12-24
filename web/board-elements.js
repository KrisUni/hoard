// Small pieces of the board's HTML: icons, buttons and the picture or model of a revision.
import { markupLayer } from './markup.js';
import { safeURL } from './revisions.js';
import { spatialLayer } from './spatial.js';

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

export const icon = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function button(action, label, glyph = '', options = {}) {
  const { css = '', value, disabled = false, compact = false, iconOnly = false, pressed, title = label } = options;
  return `<button type="button" class="sb-btn ${css}${iconOnly ? ' sb-icon' : ''}" data-sb-action="${esc(action)}"${value === undefined ? '' : ` data-sb-value="${esc(value)}"`}${disabled ? ' disabled' : ''}${pressed === undefined ? '' : ` aria-pressed="${pressed}"`} title="${esc(title)}"${iconOnly ? ` aria-label="${esc(label)}"` : ''}>${glyph ? icon(glyph) : ''}${iconOnly ? '' : `<span${compact ? ' class="sb-label-sm"' : ''}>${esc(label)}</span>`}</button>`;
}

// Generated 3D previews, keyed by source content (see previews.py). Refreshed by each mounted board.
let generated = { sources: {}, previews: {} };
// True when they are not the ones already in use.
export function setPreviews(next) {
  const changed = JSON.stringify([next.sources, next.previews]) !== JSON.stringify([generated.sources, generated.previews]);
  generated = next;
  return changed;
}
export const MODEL_FILE = /\.(glb|gltf|fbx|obj|blend)$/i;

function generatedPreview(revision) {
  if (!revision) return null;
  // A retained or unverified older revision never borrows the preview of the source as it is today (20-A).
  const digest = (typeof revision.url === 'string' && generated.sources[`draft:${revision.url}`]) ||
    (!revision.retained && !revision.unverified && revision.asset?.uid && generated.sources[`catalogue:${revision.asset.uid}`]);
  return digest ? generated.previews[digest] || null : null;
}

export function mediaURL(revision) {
  if (!revision) return '';
  if (revision.preview) return revision.preview;
  const first = revision.previews?.[0];
  if (typeof first === 'string') return first;
  if (first?.url) return first.url;
  const rendered = generatedPreview(revision)?.thumb || '';
  if (revision.url) return rendered && MODEL_FILE.test(revision.url.split(/[?#]/)[0]) ? rendered : revision.url;
  return revision.asset?.thumb && revision.asset.id && !revision.asset.offline ? `/thumb/${encodeURIComponent(revision.asset.id)}?s=1024` : rendered;
}

// The picture for a small tile. The server shrinks PNG and JPEG drafts and serves other drafts as they are.
export function tileURL(revision) {
  const url = safeURL(mediaURL(revision));
  return url.startsWith('/drafts/') && drawable(revision) ? `${url}?s=1024` : url;
}

export function matchMedia(url, extensions) {
  return extensions.test(url.split(/[?#]/)[0]);
}

export function preview(revision, { controls = false, label = '', height, fallback } = {}) {
  const url = controls ? safeURL(mediaURL(revision)) : tileURL(revision);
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
export function modelURL(revision) {
  if (!revision) return '';
  const generated = generatedPreview(revision);
  if (generated?.status === 'ready' && safeURL(generated.glb)) return generated.glb;
  const url = safeURL(revision.url);
  return url && /\.glb$/i.test(url.split(/[?#]/)[0]) ? url : '';
}

// A clip can be played, and a rig can be bent.
export const moves = ({modelStats:stats}) => !!(stats?.clips?.length || stats?.bones?.length);

export function drawable(revision) {
  const url = safeURL(mediaURL(revision));
  return url.startsWith('/thumb/') || matchMedia(url, /\.(jpe?g|png|gif|webp)$/i);
}

export function position(card) { return `left:${Number(card.x)}px;top:${Number(card.y)}px;width:${Number(card.w)}px`; }
