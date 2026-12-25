"""New UVs for every part of a GLB, for a local Hoard build script. Standard library only.

    unwrap("inputs/input-1.glb", "output/title.glb")
    unwrap("inputs/input-1.glb", "output/title.glb", density={"Head": 2, "Boot_": .7})

It picks the seams (creases first, then the back), lays the islands flat at one scale and packs them into one 0 to 1 map
without overlaps. density gives parts whose name starts with a word more or less room. Only UVs change: the shape,
normals, names, materials, weights and clips stay as they are. It also writes two files to look at: layout.png, the map,
and checker.glb, the model with squares that should look square and equally large.

It lays every part out again, so textures made for the old UVs no longer fit. A detailed model takes a few minutes.
"""
from collections import defaultdict
import heapq
import json
import math
import multiprocessing
import os
from pathlib import Path
import struct
import time
import zlib

from model_view import SIZES, _join, _matrix, _open, _place, _rows
from model_writer import chunk

SIZE = 4096                 # the map that the gaps and the printed density are meant for
CELLS = SIZE // 4           # the packer works in cells of 4 x 4 pixels
GAP = 1                     # free cells between two islands
CREASE = math.cos(math.radians(50))
STRETCH = 1.4               # the mean stretch at which an island gets another seam
BYTES = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}


# Seams: which triangles stay together.

def _fans(corners, cut=()):
    """Triangles with an own point for every fan around it, so that borders never touch in one point, and the old point of
    each new one. Triangles hold together where exactly two share an edge in opposite directions that is not in cut."""
    ahead = {}
    for n, t in enumerate(corners):
        for c in range(3):
            edge = t[c], t[c - 2]
            ahead[edge] = None if edge in ahead else 3 * n + c
    same = list(range(3 * len(corners)))

    def root(i):
        while same[i] != i:
            same[i] = same[same[i]]
            i = same[i]
        return i
    for (a, b), i in ahead.items():
        j = ahead.get((b, a))
        if a < b and i is not None and j is not None and (a, b) not in cut:
            for p, q in ((i, j - j % 3 + (j + 1) % 3), (i - i % 3 + (i + 1) % 3, j)):
                same[root(p)] = root(q)
    index, old = {}, []
    tris = []
    for n, t in enumerate(corners):
        tri = []
        for c in range(3):
            r = root(3 * n + c)
            if r not in index:
                index[r] = len(old)
                old.append(t[c])
            tri.append(index[r])
        tris.append(tuple(tri))
    return tris, old


def _pieces(corners):
    """Groups of triangle numbers that share points."""
    owners = defaultdict(list)
    for n, t in enumerate(corners):
        for i in t:
            owners[i].append(n)
    seen, out = set(), []
    for start in range(len(corners)):
        if start in seen:
            continue
        seen.add(start)
        group = [start]
        for n in group:
            for i in corners[n]:
                for m in owners.pop(i, ()):
                    if m not in seen:
                        seen.add(m)
                        group.append(m)
        out.append(sorted(group))
    return out


def _normal(points, tri):
    """(unit normal, area)"""
    (ax, ay, az), (bx, by, bz), (cx, cy, cz) = (points[i] for i in tri)
    ux, uy, uz, vx, vy, vz = bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az
    x, y, z = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
    size = math.sqrt(x * x + y * y + z * z)
    return ((x / size, y / size, z / size) if size else (0, 0, 0)), size / 2


def _sides(tris):
    """[(a, b, triangle, other triangle)] of the edges inside a surface from _fans."""
    ahead = {(t[c], t[c - 2]): n for n, t in enumerate(tris) for c in range(3)}
    return [(a, b, n, ahead[b, a]) for (a, b), n in ahead.items() if a < b and (b, a) in ahead]


def _regions(points, tris):
    """Groups of triangle numbers between creases. Splinters join the neighbor they share the longest border with."""
    faces = [_normal(points, t) for t in tris]
    group = list(range(len(tris)))

    def root(n):
        while group[n] != n:
            group[n] = group[group[n]]
            n = group[n]
        return n
    creases = []
    for a, b, n, m in _sides(tris):
        (p, one), (q, two) = faces[n], faces[m]
        if not one or not two or sum(map(float.__mul__, p, q)) > CREASE:
            group[root(n)] = root(m)
        else:
            creases.append((n, m, math.dist(points[a], points[b])))
    area, count = defaultdict(float), defaultdict(int)
    for n, (_, size) in enumerate(faces):
        area[root(n)] += size
        count[root(n)] += 1
    whole = sum(area.values())
    near = defaultdict(lambda: defaultdict(float))
    for n, m, size in creases:
        a, b = root(n), root(m)
        if a != b:
            near[a][b] += size
            near[b][a] += size
    for r in sorted(area, key=area.get):
        small = area[r] < .001 * whole or area[r] < .01 * whole and count[r] < .01 * len(tris)
        if small and near[r]:
            to = max(near[r], key=near[r].get)
            for other, size in near.pop(r).items():
                del near[other][r]
                if other != to:
                    near[to][other] += size
                    near[other][to] += size
            area[to] += area[r]
            count[to] += count[r]
            group[r] = to
    out = defaultdict(list)
    for n in range(len(tris)):
        out[root(n)].append(n)
    return list(out.values())


def _borders(tris):
    """Closed loops of border points, the one with the most points first."""
    edges = {(t[c], t[c - 2]) for t in tris for c in range(3)}
    after = {a: b for a, b in edges if (b, a) not in edges}
    loops = []
    while after:
        a, b = after.popitem()
        loop = [a]
        while b != a:
            loop.append(b)
            b = after.pop(b)
        loops.append(loop)
    return sorted(loops, key=len, reverse=True)


def _links(points, tris):
    """Point -> [(neighbor, length, cost as a seam)]. Seams are cheap along creases and expensive on the front."""
    faces = [_normal(points, t)[0] for t in tris]
    out = defaultdict(list)
    ahead = {(t[c], t[c - 2]): n for n, t in enumerate(tris) for c in range(3)}
    for (a, b), n in ahead.items():
        m = ahead.get((b, a), n)
        if a < b or m == n:
            size = math.dist(points[a], points[b])
            cost = size * (1 + 2 * max(0, faces[n][2] + faces[m][2]))
            if sum(p * q for p, q in zip(faces[n], faces[m])) < .87:
                cost *= .5
            out[a].append((b, size, cost))
            out[b].append((a, size, cost))
    return out


def _reach(links, starts, goals=(), cost=2):
    """(the first goal, else the farthest point; the point before each point on the cheapest way there)"""
    before, far = {}, dict.fromkeys(starts, 0.)
    heap = [(0., i, None) for i in starts]
    i = None
    while heap:
        d, i, came = heapq.heappop(heap)
        if i in before:
            continue
        before[i] = came
        if i in goals:
            break
        for link in links[i]:
            j, new = link[0], d + link[cost]
            if j not in before and new < far.get(j, math.inf):
                far[j] = new
                heapq.heappush(heap, (new, j, i))
        last = i
    return (i if i in goals else last), before


def _way(before, i):
    """Edges from point i back to where _reach started."""
    out = set()
    while before[i] is not None:
        out.add((min(i, before[i]), max(i, before[i])))
        i = before[i]
    return out


def _handle(points, tris):
    """Edges of a short loop around a handle of the surface, or None if it has none."""
    tris, real = list(tris), len(points)
    count = real
    for loop in _borders(tris):
        tris += [(b, a, count) for a, b in zip(loop, loop[1:] + loop[:1])]
        count += 1
    sides = defaultdict(list)
    for n, t in enumerate(tris):
        for c in range(3):
            sides[min(t[c], t[c - 1]), max(t[c], t[c - 1])].append(n)
    if count - len(sides) + len(tris) == 2:
        return None
    around = defaultdict(list)
    for a, b in sides:
        around[a].append(b)
        around[b].append(a)
    best = None
    for start in range(0, real, max(1, real // 12)):
        # The edges that neither a tree of points nor a tree of triangles needs run around the handles.
        parent, queue = {start: None}, [start]
        for a in queue:
            for b in around[a] if a < real else ():
                if b not in parent and b < real:
                    parent[b] = a
                    queue.append(b)
        tree = {(min(a, b), max(a, b)) for a, b in parent.items() if b is not None}
        tree.update((min(around[tip]), tip) for tip in range(real, count))
        group = list(range(len(tris)))

        def root(n):
            while group[n] != n:
                group[n] = group[group[n]]
                n = group[n]
            return n
        spare = []
        for edge in sorted((e for e in sides if e not in tree), key=lambda e: e[1] < real):
            a, b = map(root, sides[edge])
            if a == b:
                spare.append(edge)
            group[a] = b
        for a, b in spare:
            if b >= real:
                continue
            loop = _way(parent, a) ^ _way(parent, b) | {(a, b)}
            size = sum(math.dist(points[p], points[q]) for p, q in loop)
            if best is None or size < best[0]:
                best = size, loop
    return best and best[1]


def _cut(points, tris, cut):
    tris, old = _fans(tris, cut)
    return [points[i] for i in old], tris


def _open_up(points, tris):
    """Cuts a connected surface until it can lie flat: handles, tubes and closed shells. Small holes stay.
    It can fall apart where a cut runs past a small hole twice."""
    while len(_pieces(tris)) == 1:
        loops = _borders(tris)
        if cut := _handle(points, tris):
            points, tris = _cut(points, tris, cut)
            continue
        links = _links(points, tris)
        if not loops:                                           # from tip to tip
            one, _ = _reach(links, [0], cost=1)
            two, _ = _reach(links, [one], cost=1)
            _, before = _reach(links, [one], {two})
            cut = _way(before, two)
            if len(cut) < 2:
                return None
        else:
            size = [sum(math.dist(points[a], points[b]) for a, b in zip(o, o[1:] + o[:1])) for o in loops]
            most = max(size)
            long = [o for o, s in zip(loops, size) if s > .2 * most]
            if len(long) < 2:
                return points, tris
            goal, before = _reach(links, long[0], {i for o in long[1:] for i in o})
            cut = _way(before, goal)
        points, tris = _cut(points, tris, cut)
    return points, tris


def _dart(points, tris, deep=0):
    """One more cut, from the border to the point that is farthest from it. None if that point is not deeper than deep."""
    links, border = _links(points, tris), [i for o in _borders(tris) for i in o]
    tip, before = _reach(links, border, cost=1)
    if sum(math.dist(points[a], points[b]) for a, b in _way(before, tip)) <= deep:
        return None
    _, before = _reach(links, border, {tip})
    return _cut(points, tris, _way(before, tip))


def _halves(points, tris):
    """Two groups of triangle numbers that meet in the middle, rather along a bend than across a flat area."""
    faces = [_normal(points, t)[0] for t in tris]
    middle = [tuple(sum(points[i][c] for i in t) / 3 for c in range(3)) for t in tris]
    links = defaultdict(list)
    for _, _, n, m in _sides(tris):
        size = math.dist(middle[n], middle[m]) * (1 + 4 * (1 - sum(p * q for p, q in zip(faces[n], faces[m]))))
        links[n].append((m, size, size))
        links[m].append((n, size, size))
    one, _ = _reach(links, [0])
    two, _ = _reach(links, [one])
    _, before = _reach(links, [one, two])
    side = {one: 0, two: 1}
    for n in before:                                            # in the order in which they were reached
        if before[n] is not None:
            side[n] = side[before[n]]
    return [[n for n in side if side[n] == s] for s in (0, 1)]


# Flattening: a start without flips, then evened out.

def _rest(points, tris):
    """Per triangle: corners, area, and its own flat shape as 1 / base, foot of the height and 1 / height."""
    out = []
    for i, j, k in tris:
        (ax, ay, az), (bx, by, bz), (cx, cy, cz) = points[i], points[j], points[k]
        ux, uy, uz, vx, vy, vz = bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az
        base = math.sqrt(ux * ux + uy * uy + uz * uz)
        far = math.sqrt(vx * vx + vy * vy + vz * vz)
        base = max(base, .02 * far, 1e-6)
        foot = (ux * vx + uy * vy + uz * vz) / base
        high = max(math.sqrt(max(0., far * far - foot * foot)), .02 * max(base, far))      # needles get a sane shape
        out.append((i, j, k, base * high / 2, 1 / base, foot, 1 / high))
    return out


def _energy(shape, x, y):
    """Symmetric Dirichlet energy: 4 per unit area for an exact copy, infinite for a flip."""
    total = 0.
    for i, j, k, area, p, c, q in shape:
        a, d = (x[j] - x[i]) * p, (y[j] - y[i]) * p
        b, e = (x[k] - x[i] - a * c) * q, (y[k] - y[i] - d * c) * q
        det = a * e - b * d
        if det <= 1e-30:
            return math.inf
        total += area * (a * a + b * b + d * d + e * e) * (1 + 1 / (det * det))
    return total


def _dot(a, b):
    return sum(map(float.__mul__, a, b))


def _unroll(points, tris, shape):
    """Lays one triangle after the other next to its neighbor. Exact for strips, tubes and panels, else it can fold."""
    center = [sum(p[c] for p in points) / len(points) for c in range(3)]
    links = defaultdict(list)
    for a, b, n, m in _sides(tris):
        links[n].append((a, b, m))
        links[m].append((a, b, n))
    first = min(range(len(tris)), key=lambda n: math.dist(points[tris[n][0]], center))
    flat = [None] * len(points)

    def own(n):
        i, j, k, _, p, c, q = shape[n]
        return {i: 0j, j: complex(1 / p, 0), k: complex(c, 1 / q)}
    for i, at in own(first).items():
        flat[i] = at
    seen, queue = {first}, [first]
    for n in queue:
        for a, b, m in links[n]:
            if m in seen:
                continue
            seen.add(m)
            queue.append(m)
            corners = own(m)
            for i, at in corners.items():
                if flat[i] is None:
                    turn = (flat[b] - flat[a]) * (corners[b] - corners[a]).conjugate()
                    flat[i] = flat[a] + (at - corners[a]) * turn / (abs(turn) or 1)
    return [p.real for p in flat], [p.imag for p in flat]


def _round(points, tris):
    """Border on a circle, inside pulled tight, so that only pockets can fold. Small holes are filled for the moment."""
    loops, tris, points = _borders(tris), list(tris), list(points)
    n, own = len(points), len(tris)
    for loop in loops[1:]:
        points.append(tuple(sum(points[i][c] for i in loop) / len(loop) for c in range(3)))
        tris += [(b, a, len(points) - 1) for a, b in zip(loop, loop[1:] + loop[:1])]
    weights = defaultdict(float)
    shape = _rest(points, tris)
    for i, j, k, area, *_ in shape:
        for a, b, c in ((i, j, k), (j, k, i), (k, i, j)):
            (px, py, pz), (qx, qy, qz), (rx, ry, rz) = points[a], points[b], points[c]
            weights[min(a, b), max(a, b)] += ((px - rx) * (qx - rx) + (py - ry) * (qy - ry) + (pz - rz) * (qz - rz)) / (4 * area)
    rim = loops[0]
    size = [math.dist(points[a], points[b]) for a, b in zip(rim, rim[1:] + rim[:1])]
    count, at, whole = len(points), 0, sum(size)
    x, y = [0.] * count, [0.] * count
    fixed = set(rim)
    for a, step in zip(rim, size):
        x[a], y[a], at = math.cos(math.tau * at / whole), math.sin(math.tau * at / whole), at + step
    inner = {i: k for k, i in enumerate(sorted({i for t in tris for i in t} - fixed))}
    rx, ry, extra, edges = [0.] * len(inner), [0.] * len(inner), [0.] * len(inner), []
    for (a, b), w in weights.items():
        w = min(20., max(.05, w))
        if a in inner and b in inner:
            edges.append((inner[a], inner[b], w, 0., w))
        elif a in inner or b in inner:
            a, b = (a, b) if a in inner else (b, a)
            a = inner[a]
            extra[a] += w
            rx[a] += w * x[b]
            ry[a] += w * y[b]
    if inner:
        dx, dy = _solve(edges, extra, rx, ry, 1e-13)
        for i, k in inner.items():
            x[i], y[i] = dx[k], dy[k]
    scale = math.sqrt(sum(t[3] for t in shape[:own]) / math.pi)
    return [a * scale for a in x[:n]], [a * scale for a in y[:n]]


def _clusters(n, edges, count):
    """The number of a cluster for each of n points. Clusters are connected and about equally large."""
    links = [[] for _ in range(n)]
    for i, j, *_ in edges:
        links[i].append(j)
        links[j].append(i)

    def spread(group, queue):
        for i in queue:
            for j in links[i]:
                if group[j] is None:
                    group[j] = group[i]
                    queue.append(j)
        return queue
    order, seen = [], [None] * n
    for i in range(n):
        if seen[i] is None:
            seen[i] = 0
            order += spread(seen, [i])
    group, seeds = [None] * n, order[::-(-n // count)]
    for number, i in enumerate(seeds):
        group[i] = number
    spread(group, seeds[:])
    lone = {}                                                   # pieces without a seed
    for i in order:
        if group[i] is None:
            group[i] = lone.setdefault(0, len(seeds))
    return group, len(seeds) + len(lone)


def _coarse(n, edges, extra):
    """A function that solves the same system for whole clusters of points. It carries far what one step of the solver
    only passes on to the next point."""
    group, count = _clusters(n, edges, min(100, n // 40))
    rows = [[0.] * (2 * count) for _ in range(2 * count)]
    for i, j, a, b, c in edges:
        i, j = 2 * group[i], 2 * group[j]
        if i != j:
            for p, q, sign in ((i, i, 1), (j, j, 1), (i, j, -1), (j, i, -1)):
                rows[p][q] += sign * a
                rows[p][q + 1] += sign * b
                rows[p + 1][q] += sign * b
                rows[p + 1][q + 1] += sign * c
    for i, e in enumerate(extra):
        rows[2 * group[i]][2 * group[i]] += e
        rows[2 * group[i] + 1][2 * group[i] + 1] += e
    tiny = 1e-9 * max(row[i] for i, row in enumerate(rows))
    lower = []                                                  # Cholesky
    for i, row in enumerate(rows):
        own = []
        for other in lower:
            own.append((row[len(own)] - sum(map(float.__mul__, own, other))) / other[-1])
        own.append(math.sqrt(max(tiny, row[i] + tiny - _dot(own, own))))
        lower.append(own)
    upper = [[lower[j][i] for j in range(i, 2 * count)] for i in range(2 * count)]

    def solve(rx, ry):
        right = [0.] * (2 * count)
        for g, u, v in zip(group, rx, ry):
            right[2 * g] += u
            right[2 * g + 1] += v
        half = []
        for r, row in zip(right, lower):
            half.append((r - sum(map(float.__mul__, half, row))) / row[-1])
        out = [0.] * (2 * count)
        for i in range(2 * count - 1, -1, -1):
            out[i] = (half[i] - sum(map(float.__mul__, out[i + 1:], upper[i][1:]))) / upper[i][0]
        return out
    return group, solve


def _solve(edges, extra, rx, ry, close):
    """Conjugate gradients for a Laplacian of 2 x 2 blocks with extra on its diagonal."""
    n = len(rx)
    diagonal = [[e, 0., e] for e in extra]
    for i, j, a, b, c in edges:
        for one in (diagonal[i], diagonal[j]):
            one[0] += a
            one[1] += b
            one[2] += c
    inverse = []
    for a, b, c in diagonal:
        det = a * c - b * b
        inverse.append((c / det, -b / det, a / det))
    group, far = _coarse(n, edges, extra) if n > 400 else (None, None)

    def near(rx, ry):
        zx = [a * u + b * v for (a, b, _), u, v in zip(inverse, rx, ry)]
        zy = [b * u + c * v for (_, b, c), u, v in zip(inverse, rx, ry)]
        if far:
            more = far(rx, ry)
            zx, zy = [z + more[2 * g] for z, g in zip(zx, group)], [z + more[2 * g + 1] for z, g in zip(zy, group)]
        return zx, zy
    dx, dy = [0.] * n, [0.] * n
    px, py = zx, zy = near(rx, ry)
    rho = first = _dot(rx, zx) + _dot(ry, zy)
    for _ in range(5000):
        if rho <= first * close or rho <= 0:
            break
        qx, qy = list(map(float.__mul__, px, extra)), list(map(float.__mul__, py, extra))
        for i, j, a, b, c in edges:
            u, v = px[i] - px[j], py[i] - py[j]
            s, t = a * u + b * v, b * u + c * v
            qx[i] += s
            qy[i] += t
            qx[j] -= s
            qy[j] -= t
        bend = _dot(px, qx) + _dot(py, qy)
        if bend <= 0:
            break
        k = rho / bend
        dx, dy = [u + k * v for u, v in zip(dx, px)], [u + k * v for u, v in zip(dy, py)]
        rx, ry = [u - k * v for u, v in zip(rx, qx)], [u - k * v for u, v in zip(ry, qy)]
        zx, zy = near(rx, ry)
        new = _dot(rx, zx) + _dot(ry, zy)
        k, rho = new / rho, new
        px, py = [u + k * v for u, v in zip(zx, px)], [u + k * v for u, v in zip(zy, py)]
    return dx, dy


def _relax(shape, x, y):
    """Reweighted least squares (SLIM) from a layout without flips. Stops when two rounds in a row hardly help."""
    slow = 0
    whole, now = sum(t[3] for t in shape), _energy(shape, x, y)
    for _ in range(12 if now < math.inf else 0):
        n = len(x)
        rx, ry, links = [0.] * n, [0.] * n, {}
        for i, j, k, area, p, c, q in shape:
            a, d = (x[j] - x[i]) * p, (y[j] - y[i]) * p
            b, e = (x[k] - x[i] - a * c) * q, (y[k] - y[i] - d * c) * q
            E, F, G, H = (a + e) / 2, (a - e) / 2, (d + b) / 2, (d - b) / 2
            Q, R = math.hypot(E, H) or 1e-12, math.hypot(F, G)
            s, t = Q + R, max(1e-5, Q - R)
            w, z = (s + 1) * (s * s + 1) / s ** 3, (t + 1) * (t * t + 1) / t ** 3
            mean, half = (w + z) / 2 * area, (w - z) / 2 * area
            cos, sin = ((F * E - G * H) / (Q * R), (G * E + F * H) / (Q * R)) if R > 1e-12 else (1., 0.)
            m, o, r = mean + half * cos, half * sin, mean - half * cos
            E, H = E / Q, H / Q                                 # the nearest rotation
            a, b, d, e = E - a, -H - b, H - d, E - e
            ta, tb, td, te = m * a + o * d, m * b + o * e, o * a + r * d, o * b + r * e
            gx, gy, hy = p, -c * p * q, q                       # gradients of corners j and k
            fx, fy, ux, uy = ta * gx + tb * gy, td * gx + te * gy, tb * hy, te * hy
            rx[j] += fx
            ry[j] += fy
            rx[k] += ux
            ry[k] += uy
            rx[i] -= fx + ux
            ry[i] -= fy + uy
            jj, jk, kk = gx * gx + gy * gy, gy * hy, hy * hy
            for u, v, g in ((i, j, jj + jk), (i, k, jk + kk), (j, k, -jk)):
                link = links.setdefault((u, v) if u < v else (v, u), [0., 0., 0.])
                link[0] += g * m
                link[1] += g * o
                link[2] += g * r
        dx, dy = _solve([(i, j, *link) for (i, j), link in links.items()], [1e-12] * n, rx, ry, 1e-2)
        step = 1.
        for i, j, k, *_ in shape:                               # stay short of where the first triangle would collapse
            a, b, c, d = x[j] - x[i], y[j] - y[i], x[k] - x[i], y[k] - y[i]
            e, f, g, h = dx[j] - dx[i], dy[j] - dy[i], dx[k] - dx[i], dy[k] - dy[i]
            A, B, C = e * h - f * g, a * h + e * d - b * g - f * c, a * d - b * c
            if A + B + C > .1 * C and B >= 0:
                continue
            under = B * B - 4 * A * C
            if under < 0:
                continue
            w = -(B + math.copysign(math.sqrt(under), B)) / 2
            for t in ((w / A if abs(A) > 1e-30 else 0), (C / w if w else 0)):
                if t > 0:
                    step = min(step, .8 * t)
        for _ in range(14):
            tx, ty = [a + step * b for a, b in zip(x, dx)], [a + step * b for a, b in zip(y, dy)]
            new = _energy(shape, tx, ty)
            if new < now:
                break
            step /= 2
        else:
            break
        gain, x, y, now = now - new, tx, ty, new
        slow = slow + 1 if gain < 1e-3 * whole else 0
        if slow == 2:
            break
    return x, y


def _pocket(tris, shape, x, y):
    """Numbers of the triangles, two rows wider, in deep places that shrink to almost nothing at the start: a nostril, a socket."""
    deep, rim = set(), {i for o in _borders(tris) for i in o}
    for n, (i, j, k, _, p, c, q) in enumerate(shape):
        a, d = (x[j] - x[i]) * p, (y[j] - y[i]) * p
        if rim.isdisjoint((i, j, k)) and a * (y[k] - y[i]) * q - d * (x[k] - x[i]) * q < .01:
            deep.add(n)
    for _ in range(2 if deep else 0):
        near = {i for n in deep for i in tris[n]}
        deep |= {n for n, t in enumerate(tris) if not near.isdisjoint(t)}
    return deep


def _stretch(shape, x, y):
    """How much longer or shorter than true size a length gets at worst, as a mean by area. 1 is no distortion."""
    total = 0.
    for i, j, k, area, p, c, q in shape:
        a, d = (x[j] - x[i]) * p, (y[j] - y[i]) * p
        b, e = (x[k] - x[i] - a * c) * q, (y[k] - y[i] - d * c) * q
        Q, R = math.hypot((a + e) / 2, (d - b) / 2), math.hypot((a - e) / 2, (d + b) / 2)
        total += area * min(20, max(Q + R, 1 / max(1e-9, Q - R)))
    return total / sum(t[3] for t in shape)


def _folds(tris, x, y, scale):
    """Numbers of the triangles that lie on another part of their own island. Of two parts the smaller one is named."""
    spots, over = {}, defaultdict(set)
    left, top = min(x), min(y)
    for n, t in enumerate(tris):
        (ax, bx, cx), (ay, by, cy) = ([(x[i] - left) * scale for i in t], [(y[i] - top) * scale for i in t])
        area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        for q in range(math.ceil(min(ay, by, cy)), math.floor(max(ay, by, cy)) + 1):
            for p in range(math.ceil(min(ax, bx, cx)), math.floor(max(ax, bx, cx)) + 1):
                b = ((p - ax) * (cy - ay) - (q - ay) * (cx - ax)) / area
                c = ((bx - ax) * (q - ay) - (by - ay) * (p - ax)) / area
                if b > 1e-7 and c > 1e-7 and b + c < 1 - 1e-7:
                    m = spots.setdefault((p, q), n)
                    if m != n:
                        over[m].add(n)
                        over[n].add(m)
    on, loose = list(over), set()
    for group in sorted(_pieces([tris[n] for n in on]), key=len):
        if any(m not in loose for n in group for m in over[on[n]]):
            loose.update(on[n] for n in group)
    return loose


def _turned(shape, points, x, y):
    """Up on the model is up on the map."""
    ux = uy = 0.
    for i, j, k, area, p, c, q in shape:
        g = (points[j][1] - points[i][1]) * p
        h = (points[k][1] - points[i][1] - g * c) * q
        a, d = (x[j] - x[i]) * p, (y[j] - y[i]) * p
        b, e = (x[k] - x[i] - a * c) * q, (y[k] - y[i] - d * c) * q
        ux += area * (a * g + b * h)
        uy += area * (d * g + e * h)
    size = math.hypot(ux, uy)
    cos, sin = (uy / size, ux / size) if size > 1e-9 * sum(t[3] for t in shape) else (1., 0.)
    return [cos * a - sin * b for a, b in zip(x, y)], [sin * a + cos * b for a, b in zip(x, y)]


def _rest_of(loose, numbers, points, tris, x, y):
    """The connected pieces that are left without the loose triangles, the largest first. They keep their layout."""
    left = [n for n in range(len(tris)) if n not in loose]
    own, old = _fans([tris[n] for n in left])
    out = []
    for piece in sorted(_pieces(own), key=len, reverse=True):
        index = {}
        fresh = [tuple(index.setdefault(i, len(index)) for i in own[n]) for n in piece]
        kept = [old[i] for i in index]
        out.append(([numbers[left[n]] for n in piece], [points[i] for i in kept], fresh, [x[i] for i in kept], [y[i] for i in kept]))
    return out


def _lay_flat(job):
    """job: (points, tris) between creases. Returns [(numbers of the triangles, their corners, x, y, area, stretch)]."""
    points, corners = job
    out, todo = [], [list(range(len(corners)))]
    while todo:
        numbers = todo.pop()
        tris, old = _fans([corners[n] for n in numbers])
        groups = _pieces(tris)
        spots = [points[i] for i in old]
        opened = _open_up(spots, tris) if len(groups) == 1 else None
        if opened:
            groups = _pieces(opened[1])
        if len(groups) > 1:
            todo += [[numbers[n] for n in g] for g in groups]
            continue
        good = False
        if opened:
            spots, tris = opened
            # Nothing flat has a point deeper inside than this, so such a surface needs another seam.
            deep = .57 * math.sqrt(sum(_normal(spots, t)[1] for t in tris))
            for _ in range(8):
                spots, tris = _dart(spots, tris, deep) or (spots, tris)
            for more in (True, False):
                shape = _rest(spots, tris)
                x, y = _unroll(spots, tris, shape)
                if _energy(shape, x, y) == math.inf:
                    x, y = _round(spots, tris)
                    loose = _pocket(tris, shape, x, y)
                    if loose and sum(shape[n][3] for n in loose) < .1 * sum(t[3] for t in shape):
                        todo.append([numbers[n] for n in loose])
                        (numbers, spots, tris, x, y), *small = _rest_of(loose, numbers, spots, tris, x, y)
                        todo += [piece[0] for piece in small]
                        shape = _rest(spots, tris)
                stretch = _stretch(shape, x, y)
                if stretch < 3 or len(tris) < 200:
                    x, y = _relax(shape, x, y)
                    stretch = _stretch(shape, x, y)
                good = _energy(shape, x, y) < math.inf and stretch < STRETCH
                cut = None if good or not more else _dart(spots, tris)
                if not cut:
                    break
                spots, tris = cut
        if good or len(tris) == 1:
            loose = _folds(tris, x, y, (20 + 3 * math.sqrt(len(tris))) / math.sqrt(sum(t[3] for t in shape)))
            if loose:
                todo.append([numbers[n] for n in loose])
            for own, spots, tris, x, y in _rest_of(loose, numbers, spots, tris, x, y):
                shape = _rest(spots, tris)
                out.append((own, tris, *_turned(shape, spots, x, y), sum(t[3] for t in shape), _stretch(shape, x, y)))
        else:
            todo += [[numbers[n] for n in half] for half in _halves(spots, tris)]
    return out


# Packing: islands as rows of bits, one bit per cell.

def _outline(x, y, tris, scale):
    """(width, rows, left, top) of all cells that a triangle touches. y runs down."""
    left, top = min(x) * scale, min(y) * scale
    x, y = [a * scale - left for a in x], [a * scale - top for a in y]
    rows = [0] * (int(max(y)) + 1)
    for i, j, k in tris:
        ax, ay, bx, by, cx, cy = x[i], y[i], x[j], y[j], x[k], y[k]
        low, high = int(min(ay, by, cy)), int(max(ay, by, cy))
        a, b = int(min(ax, bx, cx)), int(max(ax, bx, cx))
        if high - low < 2 or b - a < 2:
            bits = (2 << b) - (1 << a)
            for row in range(low, high + 1):
                rows[row] |= bits
            continue
        for row in range(low, high + 1):
            near, far = math.inf, -math.inf
            for px, py, qx, qy in ((ax, ay, bx, by), (bx, by, cx, cy), (cx, cy, ax, ay)):
                if py > qy:
                    px, py, qx, qy = qx, qy, px, py
                if qy < row or py > row + 1:
                    continue
                if qy > py:
                    s, t = max(0., (row - py) / (qy - py)), min(1., (row + 1 - py) / (qy - py))
                    px, qx = px + (qx - px) * s, px + (qx - px) * t
                near, far = min(near, px, qx), max(far, px, qx)
            if near <= far:
                rows[row] |= (2 << int(far)) - (1 << int(near))
    return max(r.bit_length() for r in rows), rows, left, top


def _runs(rows):
    """[(row, [(start, length)])] of the outline with a margin of GAP cells, shifted by GAP."""
    wide = []
    for r in rows:
        for _ in range(GAP):
            r |= r << 1 | r << 2
        wide.append(r)
    out = []
    for n in range(-GAP, len(rows) + GAP):
        bits, at, parts = 0, 0, []
        for r in wide[max(0, n - GAP):n + GAP + 1]:
            bits |= r
        while bits:
            skip = (bits & -bits).bit_length() - 1
            bits >>= skip
            size = (~bits & (bits + 1)).bit_length() - 1
            parts.append((at + skip, size))
            bits >>= size
            at += skip + size
        out.append((n + GAP, parts))
    return sorted(out, key=lambda row: -max((size for _, size in row[1]), default=0))


def _pack(job):
    """job: (islands as (x, y, tris), cells per unit). Returns [(offset x, offset y)] in cells, or None if they do not fit."""
    islands, scale = job
    shapes = [_outline(*island, scale) for island in islands]
    free = [(1 << CELLS) - 1] * CELLS
    spots, begin = [None] * len(shapes), {}
    for n in sorted(range(len(shapes)), key=lambda n: -max(shapes[n][0], len(shapes[n][1])) * (shapes[n][0] + len(shapes[n][1]))):
        width, rows, left, top = shapes[n]
        high, wide = len(rows) + 2 * GAP, width + 2 * GAP
        if high > CELLS or wide > CELLS:
            return None
        need = _runs(rows)
        kind = (high // 6, wide // 6, len(rows) > 30 and n)     # small ones start where the last one of their size went
        for at_y in range(begin.get(kind, 0), CELLS - high + 1):
            spot = (1 << CELLS - wide + 1) - 1
            for y, parts in need:
                line = free[at_y + y]
                for at, size in parts:
                    fits, reach = line, 1
                    while reach * 2 <= size:
                        fits &= fits >> reach
                        reach *= 2
                    if reach < size:
                        fits &= fits >> size - reach
                    spot &= fits >> at
                if not spot:
                    break
            if spot:
                at_x = (spot & -spot).bit_length() - 1 + GAP
                begin[kind] = at_y
                for y, r in enumerate(rows):
                    free[at_y + GAP + y] &= ~(r << at_x)
                spots[n] = at_x - left, at_y + GAP - top
                break
        else:
            return None
    return spots


# The whole model.

def _workers():
    return max(1, (os.cpu_count() or 1) // 2)


def _each(work, jobs):
    """work on every job, on half of the processors where the system can copy this process."""
    if "fork" in multiprocessing.get_all_start_methods():
        try:
            pool = multiprocessing.get_context("fork").Pool(_workers())
        except OSError:                                         # a sandbox without shared locks
            return list(map(work, jobs))
        with pool:
            return pool.map(work, jobs, 1)
    return list(map(work, jobs))


def _read(doc, binary):
    """[(mesh, name, points, corners)] in world space, seen from outside. Corners are numbered per mesh, also across surfaces."""
    found, queue = {}, [(i, None) for i in doc["scenes"][doc.get("scene", 0)]["nodes"]]
    for index, above in queue:
        node = doc["nodes"][index]
        place = _join(above, _matrix(node)) if above else _matrix(node)
        queue += [(child, place) for child in node.get("children", [])]
        if "mesh" in node and node["mesh"] not in found:
            found[node["mesh"]] = node.get("name") or f"mesh {node['mesh']}", None if "skin" in node else place
    out = []
    for mesh, (name, place) in found.items():
        points, corners = [], []
        for part in doc["meshes"][mesh]["primitives"]:
            if part.get("mode", 4) != 4 or any("bufferView" not in doc["accessors"][i] or "sparse" in doc["accessors"][i]
                                               for some in (part["attributes"], *part.get("targets", [])) for i in some.values()):
                raise ValueError(f"{name} is not made of plain triangles. Export it without points, strips and sparse data.")
            start, own = len(points), _rows(doc, binary, part["attributes"]["POSITION"])
            points += [_place(place, p) for p in own] if place else own
            order = [i for i, in _rows(doc, binary, part["indices"])] if "indices" in part else range(len(own))
            corners += [(start + i, start + j, start + k) for i, j, k in zip(order[::3], order[1::3], order[2::3])]
        if place:
            (a, b, c, _), (d, e, f, _), (g, h, i, _) = place
            if a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) < 0:
                corners = [(i, k, j) for i, j, k in corners]
        out.append((mesh, name, points, corners))
    return out


def _surfaces(job):
    """job: (points, corners, step). [(numbers of the triangles, points, their corners)] of every surface between two creases.
    Points closer than step are one point. Triangles without an area are left out."""
    points, corners, step = job
    index = {}
    same = [index.setdefault(tuple(round(c / step) for c in p), i) for i, p in enumerate(points)]
    welded = [tuple(same[i] for i in t) for t in corners]
    real = [n for n, t in enumerate(welded) if len(set(t)) == 3]
    tris, old = _fans([welded[n] for n in real])
    spots, out = [points[i] for i in old], []
    for piece in _pieces(tris):
        index = {}
        own = [tuple(index.setdefault(i, len(index)) for i in tris[n]) for n in piece]
        near = [spots[i] for i in index]
        for group in _regions(near, own):
            out.append(([real[piece[n]] for n in group], near, [own[n] for n in group]))
    return out


def _write(doc, binary, uvs, path):
    """The same model with uvs[mesh][triangle][corner] as its UVs. Points are doubled only along seams."""
    data, views, accessors = bytearray(), [], []

    def view(raw):
        data.extend(bytes(-len(data) % 4))
        views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(raw)))
        data.extend(raw)
        return len(views) - 1

    def items(index):
        entry = doc["accessors"][index]
        old = doc["bufferViews"][entry["bufferView"]]
        size = {**SIZES, "MAT4": 16}[entry["type"]] * BYTES[entry["componentType"]]
        start, step = old.get("byteOffset", 0) + entry.get("byteOffset", 0), old.get("byteStride") or size
        return [bytes(binary[at:at + size]) for at in range(start, start + entry["count"] * step, step)]

    def store(rows, **about):
        size = len(rows[0])
        padded = rows if size % 4 == 0 else [r + bytes(-size % 4) for r in rows]        # a stride is a multiple of 4
        accessors.append(dict(about, bufferView=view(b"".join(padded)), count=len(rows)))
        if padded is not rows and about["type"] != "SCALAR":
            views[-1]["byteStride"] = len(padded[0])
        return len(accessors) - 1

    def copy(index, picked=None):
        about = {k: v for k, v in doc["accessors"][index].items() if k not in ("bufferView", "byteOffset", "count")}
        rows = items(index)
        return store([rows[i] for i in picked] if picked else rows, **about)
    new = json.loads(json.dumps(doc))
    for number, mesh in enumerate(new["meshes"]):
        if number not in uvs:
            raise ValueError("A mesh is not in the scene. Remove it or add it to the scene first.")
        at = 0
        for part in mesh["primitives"]:
            total = doc["accessors"][part["attributes"]["POSITION"]]["count"]
            order = [i for i, in _rows(doc, binary, part["indices"])] if "indices" in part else range(total)
            index, faces = {}, []
            for n in range(0, len(order) - 2, 3):
                faces += [index.setdefault((i, uv), len(index)) for i, uv in zip(order[n:n + 3], uvs[number][at])]
                at += 1
            picked = [i for i, _ in index]
            for some in (part["attributes"], *part.get("targets", [])):
                some.pop("TANGENT", None)                       # tangents belong to the old UVs
                some.pop("TEXCOORD_0", None)
                some.update({kind: copy(i, picked) for kind, i in some.items()})
            part["attributes"]["TEXCOORD_0"] = store([struct.pack("<2f", *uv) for _, uv in index], componentType=5126, type="VEC2")
            part["indices"] = store([struct.pack("<I", i) for i in faces], componentType=5125, type="SCALAR")
    for skin in new.get("skins", []):
        if "inverseBindMatrices" in skin:
            skin["inverseBindMatrices"] = copy(skin["inverseBindMatrices"])
    for clip in new.get("animations", []):
        for sampler in clip["samplers"]:
            sampler.update(input=copy(sampler["input"]), output=copy(sampler["output"]))
    for image in new.get("images", []):
        if "bufferView" in image:
            old = doc["bufferViews"][image["bufferView"]]
            image["bufferView"] = view(bytes(binary[old.get("byteOffset", 0):][:old["byteLength"]]))
    new.update(accessors=accessors, bufferViews=views)
    _save(new, data, path)
    return new, data


def _save(doc, data, path):
    doc["buffers"] = [dict(byteLength=len(data))]
    body = chunk(b"JSON", json.dumps(doc, allow_nan=False).encode(), b" ") + chunk(b"BIN\0", bytes(data), b"\0")
    Path(path).write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body)


def _picture(width, rows):
    def part(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", width, len(rows), 8, 2, 0, 0, 0))
            + part(b"IDAT", zlib.compress(b"".join(b"\0" + r for r in rows), 6)) + part(b"IEND", b""))


def _layout(islands):
    """A picture of the map, one color per island."""
    size = CELLS // 2
    rows = [bytearray(bytes((28, 30, 34)) * size) for _ in range(size)]
    for n, (x, y, tris) in enumerate(islands, 1):
        color = bytes(int(130 + 110 * math.cos(n * 2.4 + c * 2.1)) for c in range(3))
        _, cells, left, top = _outline(x, y, tris, size)
        for row, bits in enumerate(cells, int(top)):
            for at in range(bits.bit_length()):
                if bits >> at & 1 and row < size and int(left) + at < size:
                    rows[row][3 * (int(left) + at):3 * (int(left) + at) + 3] = color
    return _picture(size, rows)


def _checker(doc, data, path):
    squares = 128
    light, dark = (b"".join(bytes(((226, 178, 128), (112, 66, 44))[(n + odd) % 2]) * 8 for n in range(squares)) for odd in (0, 1))
    data.extend(bytes(-len(data) % 4))
    image = _picture(squares * 8, [(light, dark)[y // 8 % 2] for y in range(squares * 8)])
    doc["bufferViews"].append(dict(buffer=0, byteOffset=len(data), byteLength=len(image)))
    data.extend(image)
    look = dict(name="Checker", pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0, roughnessFactor=.9))
    doc.update(images=[dict(bufferView=len(doc["bufferViews"]) - 1, mimeType="image/png")], textures=[dict(source=0)], materials=[look])
    for mesh in doc["meshes"]:
        for part in mesh["primitives"]:
            part["material"] = 0
    _save(doc, data, path)


def unwrap(source, output, density=None):
    """See the top of this file. Prints how it went and returns {part name: (islands, mean stretch)}."""
    clock = time.time()
    doc, binary = _open(source)
    meshes = _read(doc, binary)
    if not meshes:
        raise ValueError("This model has no triangles.")
    for start in density or {}:
        if not any(name.startswith(start) for _, name, *_ in meshes):
            raise ValueError(f"No part starts with {start}.")
    step = 1e-6 * max(max(axis) - min(axis) for axis in zip(*(p for _, _, points, _ in meshes for p in points))) or 1e-6
    jobs = [(m, numbers, points, tris) for m, found in enumerate(_each(_surfaces, [(p, c, step) for _, _, p, c in meshes]))
            for numbers, points, tris in found]
    jobs.sort(key=lambda job: -len(job[1]))
    print(f"{len(meshes)} parts, {len(jobs)} surfaces between creases", flush=True)
    islands, about = [], defaultdict(list)
    for (m, numbers, *_), flat in zip(jobs, _each(_lay_flat, [job[2:] for job in jobs])):
        name = meshes[m][1]
        more = next((v for k, v in sorted((density or {}).items(), key=lambda d: -len(d[0])) if name.startswith(k)), 1)
        for own, tris, x, y, area, stretch in flat:
            islands.append((m, [numbers[n] for n in own], [a * more for a in x], [-a * more for a in y], tris, area * more * more))
            about[name].append((area, stretch))
    print(f"{len(islands)} islands laid flat after {time.time() - clock:.0f} s", flush=True)
    whole, shapes, spots, tried = sum(i[5] for i in islands), [i[2:5] for i in islands], None, 0
    while not spots:                                            # the largest scale at which all of them fit
        if tried > 200:
            raise ValueError("The islands do not fit on one map.")
        scales = [math.sqrt(.84 * .975 ** (tried + n) / whole) * CELLS for n in range(_workers())]
        tried += len(scales)
        spots, scale = next(((s, c) for s, c in zip(_each(_pack, [(shapes, c) for c in scales]), scales) if s), (None, 0))
    uvs, placed = {mesh: [None] * len(corners) for mesh, _, _, corners in meshes}, []
    known = defaultdict(dict)
    for (m, numbers, x, y, tris, _), (left, top) in zip(islands, spots):
        u, v = [(a * scale + left) / CELLS for a in x], [(a * scale + top) / CELLS for a in y]
        placed.append((u, v, tris))
        mesh, _, points, corners = meshes[m]
        for n, tri in zip(numbers, tris):
            uvs[mesh][n] = [(u[i], v[i]) for i in tri]
            known[mesh].update((points[i], uv) for i, uv in zip(corners[n], uvs[mesh][n]))
    for mesh, _, points, corners in meshes:
        for n, uv in enumerate(uvs[mesh]):
            if not uv:                                          # no area, so any point of the map will do
                uvs[mesh][n] = [next((known[mesh][points[i]] for i in corners[n] if points[i] in known[mesh]), (0., 0.))] * 3
    new, data = _write(doc, binary, uvs, output)
    Path("layout.png").write_bytes(_layout(placed))
    _checker(new, data, "checker.glb")
    result = {name: (len(found), sum(a * s for a, s in found) / sum(a for a, _ in found)) for name, found in about.items()}
    print(f"{output}: {whole * scale ** 2 / CELLS ** 2:.0%} of the map used, {scale * SIZE / CELLS / 100:.1f} px per cm at {SIZE} px, "
          f"{time.time() - clock:.0f} s")
    print("Most stretched (1 is none):", ", ".join(f"{name} {s:.2f}" for name, (_, s) in sorted(result.items(), key=lambda r: -r[1][1])[:6]))
    print("Most islands:", ", ".join(f"{name} {n}" for name, (n, _) in sorted(result.items(), key=lambda r: -r[1][0])[:6]))
    print("Look at layout.png and at a render of checker.glb.")
    return result
