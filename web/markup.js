const COLORS = [
  ['#ff6b73', 'Red'],
  ['#ffdb70', 'Yellow'],
  ['#8ef0b9', 'Mint'],
  ['#78baff', 'Blue'],
  ['#ffffff', 'White'],
  ['#171b1b', 'Black'],
];
const validCoordinate = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const validDimension = (value) => Number.isSafeInteger(value) && value > 0;
const penWidth = (width, height) => Math.min(width, height) * 0.008;
const pointText = ([x, y], width, height) => `${x * width} ${y * height}`;

function cleanPaths(strokes) {
  if (!Array.isArray(strokes?.paths)) return [];
  return strokes.paths.flatMap((path) => {
    if (!COLORS.some(([color]) => color === path?.color) || !Array.isArray(path.points)) return [];
    const points = path.points.filter((point) => Array.isArray(point) && point.length === 2 && validCoordinate(point[0]) && validCoordinate(point[1]));
    return points.length ? [{ color: path.color, points }] : [];
  });
}

function pathData(points, width, height) {
  const first = pointText(points[0], width, height);
  const rest = points.slice(1).map((point) => pointText(point, width, height));
  return `M${first} L${rest.join(' L') || first}`;
}

export function markupLayer(strokes, { fit = 'cover' } = {}) {
  if (!validDimension(strokes?.width) || !validDimension(strokes?.height)) return '';
  const { width, height } = strokes;
  const paths = cleanPaths(strokes);
  if (!paths.length) return '';
  const preserve = fit === 'contain' ? 'meet' : 'slice';
  return `<svg class="sb-markup-layer" aria-hidden="true" focusable="false" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid ${preserve}" fill="none" stroke-width="${penWidth(width, height)}" stroke-linecap="round" stroke-linejoin="round">${paths.map(({ color, points }) => `<path stroke="${color}" d="${pathData(points, width, height)}"/>`).join('')}</svg>`;
}
