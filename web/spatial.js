const PEN_WIDTH = 0.008;
const MIN_WIDTH = 0.001;
const PEN_COLOR = '#ff6b73';
const NOTE_COLOR = '#ffdb70';
export const MASK_STYLES = Object.freeze({
  preserve: { color: '#83e7a5', name: 'mask-preserve.png', direction: 'Keep the selected areas intact.' },
  remove: { color: '#f7757e', name: 'mask-remove.png', direction: 'Remove the content in the selected areas.' },
  modify: { color: '#79baff', name: 'mask-modify.png', direction: 'Edit the selected areas using the request and notes.' },
  move: { color: '#c4a0ff', name: 'mask-move-source.png', direction: 'Use these areas of the original image as move sources.' },
});
const MARKUP_FILE = 'annotated.png';
const DESTINATION_FILE = 'mask-move-destination.png';
const TRANSLUCENT = 0.36;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const color = (value, fallback) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
const number = (value, fallback, min, max) => Number.isFinite(value) ? clamp(value, min, max) : fallback;
const coordinate = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const point = (value) => Array.isArray(value) && value.length === 2 && coordinate(value[0]) && coordinate(value[1]);
const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const imageURL = (url) => typeof url === 'string' && /^\/(?![\/\\])/.test(url) && !/[\\\u0000-\u001f]/.test(url) ? url : '';

export function normalizeSpatial(markup) {
  const width = positive(markup?.width) ? markup.width : 0;
  const height = positive(markup?.height) ? markup.height : 0;
  const incoming = Array.isArray(markup?.layers) ? markup.layers : Array.isArray(markup?.paths)
    ? markup.paths.map((path) => ({ ...path, type: 'draw' })) : [];
  const used = new Set();
  const layers = incoming.flatMap((layer, index) => {
    const { type } = layer || {};
    if (!['draw', 'arrow', 'mask', 'note', 'move', 'erase'].includes(type)) return [];
    let id = typeof layer.id === 'string' && layer.id ? layer.id : `layer-${index + 1}`;
    while (used.has(id)) id += '_';
    const base = { id, type };
    let clean;
    if (type === 'note') {
      const text = typeof layer.text === 'string' ? layer.text.trim().slice(0, 500) : '';
      if (!coordinate(layer.x) || !coordinate(layer.y) || !text) return [];
      clean = { ...base, x: layer.x, y: layer.y, text, color: color(layer.color, NOTE_COLOR) };
    } else if (type === 'move') {
      if (typeof layer.sourceId !== 'string' || !layer.sourceId) return [];
      clean = {
        ...base, sourceId: layer.sourceId,
        dx: number(layer.dx, 0, -4, 4), dy: number(layer.dy, 0, -4, 4),
        scale: number(layer.scale, 1, 0.05, 10),
        rotation: Number.isFinite(layer.rotation) ? layer.rotation % (2 * Math.PI) : 0,
        flipX: layer.flipX === true, flipY: layer.flipY === true,
      };
    } else {
      const points = Array.isArray(layer.points) ? layer.points.filter(point).map((position) => [...position]) : [];
      if (!points.length) return [];
      clean = { ...base, points, width: number(layer.width, PEN_WIDTH, MIN_WIDTH, 1) };
      if (type === 'mask') {
        if (!Object.hasOwn(MASK_STYLES, layer.intent)) return [];
        clean.intent = layer.intent;
      }
      if (type === 'draw' || type === 'arrow') clean.color = color(layer.color, PEN_COLOR);
    }
    used.add(id);
    return [clean];
  });
  const sources = new Set(layers.filter((layer) => layer.type === 'mask' && layer.intent === 'move').map((layer) => layer.id));
  return { version: 2, width, height, layers: layers.filter((layer) => layer.type !== 'move' || sources.has(layer.sourceId)) };
}

function box(minX, minY, maxX, maxY) {
  return { minX, minY, maxX, maxY, x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

export function spatialBounds(layer, width = 1, height = 1) {
  if (layer?.type === 'note') {
    const { left, top, boxWidth, boxHeight } = noteGeometry(layer, width, height);
    return box(left / width, top / height, (left + boxWidth) / width, (top + boxHeight) / height);
  }
  if (!layer?.points?.length) return box(0, 0, 0, 0);
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (const [x, y] of layer.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const radius = (layer.width ?? PEN_WIDTH) * Math.min(width, height) / 2;
  return box(Math.max(0, minX - radius / width), Math.max(0, minY - radius / height),
    Math.min(1, maxX + radius / width), Math.min(1, maxY + radius / height));
}

function movePose(source, move, width, height) {
  const bounds = spatialBounds(source, width, height);
  return {
    bounds,
    fromX: bounds.x * width, fromY: bounds.y * height,
    toX: (bounds.x + (move.dx ?? 0)) * width, toY: (bounds.y + (move.dy ?? 0)) * height,
    sx: (move.scale ?? 1) * (move.flipX ? -1 : 1), sy: (move.scale ?? 1) * (move.flipY ? -1 : 1),
    rotation: move.rotation ?? 0,
  };
}

export function moveBounds(source, move, width = 1, height = 1) {
  if (!source?.points?.length) return null;
  const { bounds, fromX, fromY, toX, toY, sx, sy, rotation } = movePose(source, move, width, height);
  const horizontal = (bounds.maxX - bounds.minX) * width * Math.abs(sx) / 2;
  const vertical = (bounds.maxY - bounds.minY) * height * Math.abs(sy) / 2;
  const cosine = Math.abs(Math.cos(rotation));
  const sine = Math.abs(Math.sin(rotation));
  const dx = cosine * horizontal + sine * vertical;
  const dy = sine * horizontal + cosine * vertical;
  return box((toX - dx) / width, (toY - dy) / height, (toX + dx) / width, (toY + dy) / height);
}

function sceneFor(layers) {
  const erasers = [];
  const sources = new Map();
  layers.forEach((layer, index) => {
    if (layer.type === 'erase') erasers.push({ layer, index });
    if (layer.type === 'mask' && layer.intent === 'move') sources.set(layer.id, { layer, index });
  });
  const moves = layers.flatMap((move) => {
    const source = move.type === 'move' && sources.get(move.sourceId);
    return source ? [{ move, source: source.layer, erasers: erasers.filter(({ index }) => index > source.index).map(({ layer }) => layer) }] : [];
  });
  return { moves, erasers };
}

const penPixels = (layer, width, height) => layer.width * Math.min(width, height);

function arrowHead([[x0, y0], [x, y]], weight, shortSide) {
  const length = Math.hypot(x - x0, y - y0);
  if (!length) return null;
  const angle = Math.atan2(y - y0, x - x0);
  const head = Math.min(length * 0.55, Math.max(weight * 4, shortSide * 0.04));
  return [
    [x - head * Math.cos(angle - 0.52), y - head * Math.sin(angle - 0.52)],
    [x, y],
    [x - head * Math.cos(angle + 0.52), y - head * Math.sin(angle + 0.52)],
  ];
}

function brushPoints(layer, width, height, left = 0, top = 0) {
  const points = layer.type === 'arrow' ? [layer.points[0], layer.points.at(-1)] : layer.points;
  return points.map(([x, y]) => [x * width - left, y * height - top]);
}

function noteGeometry(note, width, height) {
  const font = Math.min(width, height) * 0.027;
  const lineHeight = font * 1.3;
  const pad = font * 0.65;
  const wrap = 25;
  const rows = [];
  for (const line of note.text.split(/\r?\n/)) {
    let row = '';
    for (const word of line.trim().split(/\s+/)) {
      if (row && row.length + word.length + 1 > wrap) { rows.push(row); row = ''; }
      const chars = Array.from(word);
      while (chars.length > wrap) rows.push(chars.splice(0, wrap).join(''));
      row = [row, chars.join('')].filter(Boolean).join(' ');
    }
    rows.push(row);
  }
  const lines = rows.slice(0, 5);
  if (rows.length > lines.length) lines[4] = `${lines[4].trimEnd().replace(/.$/u, '')}…`;
  const boxWidth = Math.max(4, ...lines.map((line) => Array.from(line).length)) * font * 0.67 + 2 * pad;
  const boxHeight = lines.length * lineHeight + 2 * pad;
  const ax = note.x * width, ay = note.y * height;
  const gap = font * 1.1;
  const left = clamp(ax + gap + boxWidth <= width - pad ? ax + gap : ax - boxWidth - gap, pad, width - boxWidth - pad);
  const top = clamp(ay - boxHeight - gap >= pad ? ay - boxHeight - gap : ay + gap, pad, height - boxHeight - pad);
  const linkX = clamp(ax, left, left + boxWidth);
  const linkY = clamp(ay, top, top + boxHeight);
  const rgb = note.color.slice(1).match(/../g).map((value) => parseInt(value, 16));
  const ink = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 >= 145 ? '#141918' : '#ffffff';
  return { ax, ay, linkX, linkY, left, top, boxWidth, boxHeight, pad, font, lineHeight, lines, ink };
}

function canvasFor(width, height) {
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawPath(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const position of points.slice(1)) ctx.lineTo(...position);
  ctx.stroke();
}

function paintBrush(ctx, layer, width, height, ink, left, top) {
  const points = brushPoints(layer, width, height, left, top);
  const weight = penPixels(layer, width, height);
  ctx.strokeStyle = ctx.fillStyle = ink;
  ctx.lineWidth = weight;
  ctx.lineCap = ctx.lineJoin = 'round';
  if (points.length === 1 || points.every(([x, y]) => x === points[0][0] && y === points[0][1])) {
    ctx.beginPath();
    ctx.arc(...points[0], weight / 2, 0, Math.PI * 2);
    ctx.fill();
  } else drawPath(ctx, points);
  if (layer.type === 'arrow') {
    const head = arrowHead(points, weight, Math.min(width, height));
    if (head) drawPath(ctx, head);
  }
}

function paintNote(ctx, layer, width, height) {
  const { ax, ay, linkX, linkY, left, top, boxWidth, boxHeight, pad, font, lineHeight, lines, ink } = noteGeometry(layer, width, height);
  ctx.strokeStyle = ctx.fillStyle = layer.color;
  ctx.lineWidth = font * 0.12;
  drawPath(ctx, [[ax, ay], [linkX, linkY]]);
  ctx.beginPath();
  ctx.arc(ax, ay, font * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(left, top, boxWidth, boxHeight);
  ctx.fillStyle = ink;
  ctx.font = `600 ${font}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  lines.forEach((line, index) => ctx.fillText(line, left + pad, top + pad + (index + 0.5) * lineHeight, boxWidth - 2 * pad));
}

function sourceTile(image, { source, erasers }, width, height) {
  const bounds = spatialBounds(source, width, height);
  const left = Math.floor(bounds.minX * width);
  const top = Math.floor(bounds.minY * height);
  const tile = canvasFor(Math.max(1, Math.ceil(bounds.maxX * width) - left), Math.max(1, Math.ceil(bounds.maxY * height) - top));
  const ctx = tile.getContext('2d');
  paintBrush(ctx, source, width, height, '#ffffff', left, top);
  ctx.globalCompositeOperation = 'destination-out';
  for (const eraser of erasers) paintBrush(ctx, eraser, width, height, '#ffffff', left, top);
  if (image) {
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(image, -left, -top, width, height);
  }
  return { tile, left, top };
}

function paintMovedTile(ctx, tile, { move, source }, width, height) {
  const { fromX, fromY, toX, toY, sx, sy, rotation } = movePose(source, move, width, height);
  ctx.save();
  ctx.translate(toX, toY);
  ctx.rotate(rotation);
  ctx.scale(sx, sy);
  ctx.drawImage(tile.tile, tile.left - fromX, tile.top - fromY);
  ctx.restore();
}

function paintMoves(ctx, image, moves, width, height) {
  if (!image || !moves.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (const move of new Map(moves.map((entry) => [entry.source.id, entry])).values()) {
    const { tile, left, top } = sourceTile(null, move, width, height);
    ctx.drawImage(tile, left, top);
  }
  ctx.restore();
  for (const move of moves) paintMovedTile(ctx, sourceTile(image, move, width, height), move, width, height);
}

export function paintSpatial(ctx, image, markup, options = {}) {
  if (!ctx) return;
  const { masks = true, notes = true, x = 0, y = 0, width = ctx.canvas.width, height = ctx.canvas.height, normalized = false } = options;
  if (width <= 0 || height <= 0) return;
  const { layers } = normalized ? markup : normalizeSpatial(markup);
  const { moves, erasers } = sceneFor(layers);
  ctx.save();
  ctx.translate(x, y);
  ctx.clearRect(0, 0, width, height);
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  if (image) ctx.drawImage(image, 0, 0, width, height);
  paintMoves(ctx, image, moves, width, height);
  const overlay = erasers.length ? canvasFor(Math.ceil(width), Math.ceil(height)) : null;
  const annotations = overlay ? overlay.getContext('2d') : ctx;
  for (const layer of layers) {
    if (layer.type === 'draw' || layer.type === 'arrow') paintBrush(annotations, layer, width, height, layer.color);
    if (layer.type === 'note' && notes) paintNote(annotations, layer, width, height);
    if (layer.type === 'mask' && masks) {
      annotations.globalAlpha = TRANSLUCENT;
      paintBrush(annotations, layer, width, height, MASK_STYLES[layer.intent].color);
      annotations.globalAlpha = 1;
    }
    if (layer.type === 'erase') {
      annotations.globalCompositeOperation = 'destination-out';
      paintBrush(annotations, layer, width, height, '#ffffff');
      annotations.globalCompositeOperation = 'source-over';
    }
  }
  if (overlay) ctx.drawImage(overlay, 0, 0);
  ctx.restore();
}

export const drawSpatial = paintSpatial;

function svgPath(points, ink, weight, extra = '') {
  if (points.length === 1 || points.every(([x, y]) => x === points[0][0] && y === points[0][1])) {
    const [x, y] = points[0];
    return `<circle cx="${x}" cy="${y}" r="${weight / 2}" fill="${ink}"${extra}/>`;
  }
  return `<path d="M${points.map(([x, y]) => `${x} ${y}`).join(' L')}" stroke="${ink}" stroke-width="${weight}"${extra}/>`;
}

function svgBrush(layer, width, height, ink, extra) {
  const weight = penPixels(layer, width, height);
  const points = brushPoints(layer, width, height);
  const line = svgPath(points, ink, weight, extra);
  const head = layer.type === 'arrow' && arrowHead(points, weight, Math.min(width, height));
  return head ? line + svgPath(head, ink, weight) : line;
}

function svgNote(layer, width, height) {
  const { ax, ay, linkX, linkY, left, top, boxWidth, boxHeight, pad, font, lineHeight, lines, ink } = noteGeometry(layer, width, height);
  const connector = svgPath([[ax, ay], [linkX, linkY]], layer.color, font * 0.12);
  const anchor = `<circle cx="${ax}" cy="${ay}" r="${font * 0.28}" fill="${layer.color}"/>`;
  const paper = `<rect x="${left}" y="${top}" width="${boxWidth}" height="${boxHeight}" fill="${layer.color}"/>`;
  const text = lines.map((line, index) => `<text x="${left + pad}" y="${top + pad + (index + 0.5) * lineHeight}">${esc(line)}</text>`).join('');
  return `${connector}${anchor}${paper}<g fill="${ink}" font-family="system-ui, sans-serif" font-size="${font}" font-weight="600" dominant-baseline="central">${text}</g>`;
}

let svgSequence = 0;

export function spatialLayer(markup, { fit = 'cover', url } = {}) {
  const { width, height, layers } = normalizeSpatial(markup);
  if (!width || !height || !layers.length) return '';
  const { moves, erasers } = sceneFor(layers);
  const preserve = fit === 'contain' ? 'meet' : 'slice';
  const image = imageURL(url);
  const defs = [];
  const prefix = `hoard-spatial-${++svgSequence}`;
  const mask = (body) => {
    const id = `${prefix}-${defs.length}`;
    defs.push(`<mask id="${id}" x="0" y="0" width="${width}" height="${height}" maskUnits="userSpaceOnUse" mask-type="luminance">${body}</mask>`);
    return `url(#${id})`;
  };
  const erasedBy = (list) => list.map((layer) => svgBrush(layer, width, height, '#000000')).join('');
  const movedTiles = [];
  const sourceGuides = [];
  for (const move of moves) {
    const pose = movePose(move.source, move.move, width, height);
    const shape = mask(svgBrush(move.source, width, height, '#ffffff') + erasedBy(move.erasers));
    if (image) sourceGuides.push(`<rect width="${width}" height="${height}" fill="#18252e" mask="${shape}"/>`);
    const transform = `translate(${pose.toX} ${pose.toY}) rotate(${pose.rotation * 180 / Math.PI}) scale(${pose.sx} ${pose.sy}) translate(${-pose.fromX} ${-pose.fromY})`;
    const content = image ? `<image href="${esc(image)}" width="${width}" height="${height}" preserveAspectRatio="none" mask="${shape}"/>`
      : `<rect width="${width}" height="${height}" fill="${MASK_STYLES.move.color}" opacity="${TRANSLUCENT}" mask="${shape}"/>`;
    movedTiles.push(`<g transform="${transform}">${content}</g>`);
  }
  const svgAnnotation = (layer) => {
    if (layer.type === 'note') return svgNote(layer, width, height);
    if (layer.type === 'mask') return svgBrush(layer, width, height, MASK_STYLES[layer.intent].color, ` opacity="${TRANSLUCENT}"`);
    if (layer.type === 'draw' || layer.type === 'arrow') return svgBrush(layer, width, height, layer.color);
    return '';
  };
  const annotations = [];
  let start = 0;
  erasers.forEach(({ index }, eraserIndex) => {
    const body = layers.slice(start, index).map(svgAnnotation).join('');
    start = index + 1;
    if (!body) return;
    const shape = mask(`<rect width="${width}" height="${height}" fill="#ffffff"/>${erasedBy(erasers.slice(eraserIndex).map(({ layer }) => layer))}`);
    annotations.push(`<g mask="${shape}">${body}</g>`);
  });
  annotations.push(layers.slice(start).map(svgAnnotation).join(''));
  return `<svg class="sb-markup-layer" aria-hidden="true" focusable="false" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid ${preserve}" fill="none" stroke-linecap="round" stroke-linejoin="round"><defs>${defs.join('')}</defs>${sourceGuides.join('')}${movedTiles.join('')}${annotations.join('')}</svg>`;
}

export const spatialOverlay = spatialLayer;

function attachmentNames(layers, moves) {
  if (!layers.some(({ type }) => type !== 'erase')) return [];
  const usedIntents = new Set(layers.filter(({ type }) => type === 'mask').map(({ intent }) => intent));
  const names = [MARKUP_FILE, ...Object.entries(MASK_STYLES)
    .filter(([intent]) => usedIntents.has(intent))
    .map(([, { name }]) => name)];
  if (moves.length) names.push(DESTINATION_FILE);
  return names;
}

export function spatialFileNames(markup) {
  const { layers } = normalizeSpatial(markup);
  return attachmentNames(layers, sceneFor(layers).moves);
}

async function loadImage(source) {
  const objectURL = source instanceof Blob ? URL.createObjectURL(source) : '';
  const url = objectURL || imageURL(source);
  if (!url) throw new Error('Choose a local image for the spatial brief.');
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not load the original image for the spatial brief.'));
      image.src = url;
    });
  } finally {
    if (objectURL) URL.revokeObjectURL(objectURL);
  }
}

async function canvasPNG(canvas) {
  const blob = typeof canvas.convertToBlob === 'function'
    ? await canvas.convertToBlob({ type: 'image/png' })
    : await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob?.size) throw new Error('Could not encode the spatial attachment as PNG.');
  return blob;
}

function paintMask(ctx, layers, intent, moves, width, height) {
  ctx.clearRect(0, 0, width, height);
  if (intent) {
    for (const layer of layers) {
      if (layer.type === 'mask' && layer.intent === intent) paintBrush(ctx, layer, width, height, '#ffffff');
      if (layer.type === 'erase') {
        ctx.globalCompositeOperation = 'destination-out';
        paintBrush(ctx, layer, width, height, '#ffffff');
        ctx.globalCompositeOperation = 'source-over';
      }
    }
  } else {
    for (const move of moves) paintMovedTile(ctx, sourceTile(null, move, width, height), move, width, height);
  }
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';
}

export async function spatialFiles(source, markup) {
  const normalized = normalizeSpatial(markup);
  const { layers } = normalized;
  const { moves } = sceneFor(layers);
  const names = attachmentNames(layers, moves);
  if (!names.length) return [];
  const image = await loadImage(source);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!width || !height) throw new Error('The original image has no drawable area.');
  const canvas = canvasFor(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create an image canvas for the spatial brief.');
  paintSpatial(ctx, image, normalized, { normalized: true });
  const files = [{ name: MARKUP_FILE, blob: await canvasPNG(canvas) }];
  for (const name of names.slice(1)) {
    const intent = Object.keys(MASK_STYLES).find((intent) => MASK_STYLES[intent].name === name);
    paintMask(ctx, layers, intent, moves, width, height);
    files.push({ name, blob: await canvasPNG(canvas) });
  }
  return files;
}

function position(x, y) {
  return `(${Number((x * 100).toFixed(2))}%, ${Number((y * 100).toFixed(2))}%)`;
}

export function spatialInstructions(markup) {
  const { layers, width, height } = normalizeSpatial(markup);
  const { moves } = sceneFor(layers);
  const names = attachmentNames(layers, moves);
  if (!names.length) return '';
  const directions = [`${MARKUP_FILE} shows the original image with drawings, arrows, pinned notes, and any masks or moved cutouts.`];
  if (names.length > 1) directions.push('All PNGs use the original image dimensions. White marks the selected areas in each mask and black marks areas outside the mask.');
  Object.values(MASK_STYLES).forEach(({ name, direction }) => {
    if (names.includes(name)) directions.push(`${name}. ${direction}`);
  });
  if (moves.length) directions.push(`${DESTINATION_FILE}. Place the transformed cutouts in these areas.`);
  if (layers.some(({ type }) => type === 'note' || type === 'arrow' || type === 'move')) {
    directions.push('Coordinates are percentages of image width and height, measured from the top left.');
  }
  for (const layer of layers) {
    if (layer.type === 'note') directions.push(`Note pinned at ${position(layer.x, layer.y)}\n${layer.text}`);
    if (layer.type === 'arrow') directions.push(`Arrow from ${position(...layer.points[0])} to ${position(...layer.points.at(-1))}.`);
  }
  moves.forEach(({ source, move }, index) => {
    const imageWidth = width || 1, imageHeight = height || 1;
    const { bounds } = movePose(source, move, imageWidth, imageHeight);
    const destination = position(bounds.x + move.dx, bounds.y + move.dy);
    const scale = Number((move.scale * 100).toFixed(2));
    const degrees = Number((move.rotation * 180 / Math.PI).toFixed(2));
    const flips = [move.flipX && 'horizontal', move.flipY && 'vertical'].filter(Boolean);
    directions.push(`Cutout ${index + 1} moves from source center ${position(bounds.x, bounds.y)} to destination center ${destination}. Scale ${scale}%. Flip ${flips.join(' and ') || 'none'}. Rotate ${degrees}° clockwise after scaling and flipping around the source center.`);
  });
  return directions.join('\n');
}
