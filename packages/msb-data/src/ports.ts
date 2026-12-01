/**
 * Laying port tiles round a board (rules §3.1.1, §8.2.4): one 4-hex port tile per team, attached to the outer edge.
 *
 * The tile, as drawn: the dock (its port hex, the only sea hex) with the castle beach south of it, and the town's two hexes to the
 * dock's north-east and south-east. It may be turned in 60° steps and mirrored, so it fits any stretch of the board's edge.
 * A tile fits where its dock and beach touch the board, its town sticks out (not touching it), the dock opens onto at least two
 * open-sea hexes of the board, and it overlaps neither the board nor another tile.
 *
 * Layouts (designer, v0.157), docks always at least 3 hexes apart:
 * - opposite: as far apart as possible;
 * - near: as close together as allowed;
 * - random.
 */

import { Rng } from '@msb/engine';
import { distance, hexKey, neighbor, type Direction, type Hex } from '@msb/hex';
import { parseHexKey, type GameMap, type MapHex } from '@msb/msb-rules';

export type PortLayout = 'opposite' | 'near' | 'random';

/** Docks at least this far apart (designer, v0.157). */
export const MIN_PORT_DISTANCE = 3;

export interface PortTile {
  /** The port hex: the tile's only sea hex, where the team's ships start and score. */
  readonly dock: string;
  readonly beach: string;
  readonly town: readonly [string, string];
  readonly turn: number;
  readonly mirrored: boolean;
  /** The heading a ship starts with: out of the dock, onto the board. */
  readonly heading: Direction;
  /** The board hex in front of the dock, along `heading`: where a team's second ship starts. */
  readonly front: string;
}

/** The tile as drawn, as directions from the dock: beach S; town NE and SE. */
const BEACH: Direction = 3;
const TOWN: readonly [Direction, Direction] = [1, 2];

const turnDir = (d: number, turn: number, mirrored: boolean): Direction => ((((mirrored ? 6 - d : d) + turn) % 6) + 6) % 6 as Direction;

/** Every way a port tile fits round the board. */
export function portTiles(board: GameMap): PortTile[] {
  const on = (h: Hex) => board.hexes[hexKey(h)] !== undefined;
  // Open sea: no current or whirlpool, and no wreck or spawn point (a second ship starts in front of the dock).
  const tokens = new Set([...(board.startWrecks ?? []), ...Object.values(board.spawnPoints ?? {})]);
  const openSea = (h: Hex) => {
    const x: MapHex | undefined = board.hexes[hexKey(h)];
    return x !== undefined && x.terrain === 'sea' && !x.current && x.whirlpool === undefined && !tokens.has(hexKey(h));
  };
  const touches = (h: Hex) => ([0, 1, 2, 3, 4, 5] as Direction[]).some((d) => on(neighbor(h, d)));
  // Off-board hexes next to the board: where a dock can go.
  const rim = new Map<string, Hex>();
  for (const key of Object.keys(board.hexes)) {
    for (const d of [0, 1, 2, 3, 4, 5] as Direction[]) {
      const n = neighbor(parseHexKey(key), d);
      if (!on(n)) rim.set(hexKey(n), n);
    }
  }
  const tiles: PortTile[] = [];
  for (const [dockKey, dock] of [...rim].sort(([a], [b]) => a.localeCompare(b))) {
    for (const mirrored of [false, true]) {
      for (let turn = 0; turn < 6; turn++) {
        const beach = neighbor(dock, turnDir(BEACH, turn, mirrored));
        const town = TOWN.map((d) => neighbor(dock, turnDir(d, turn, mirrored))) as [Hex, Hex];
        if (on(beach) || town.some(on) || !touches(beach) || town.some(touches)) continue;
        // Out of the dock, away from the town; the first way that leads to open sea is her starting heading.
        const out = TOWN.map((d) => turnDir(d + 3, turn, mirrored)).reverse();
        const seaWays = ([0, 1, 2, 3, 4, 5] as Direction[]).filter((d) => openSea(neighbor(dock, d)));
        const heading = out.find((d) => seaWays.includes(d));
        if (seaWays.length < 2 || heading === undefined) continue;
        tiles.push({
          dock: dockKey,
          beach: hexKey(beach),
          town: [hexKey(town[0]), hexKey(town[1])],
          turn,
          mirrored,
          heading,
          front: hexKey(neighbor(dock, heading)),
        });
      }
    }
  }
  return tiles;
}

const hexesOf = (t: PortTile) => [t.dock, t.beach, ...t.town];
const apart = (a: PortTile, b: PortTile) =>
  distance(parseHexKey(a.dock), parseHexKey(b.dock)) >= MIN_PORT_DISTANCE && !hexesOf(a).some((h) => hexesOf(b).includes(h));
const fits = (chosen: readonly PortTile[], t: PortTile) => chosen.every((c) => apart(c, t));
const dist = (a: PortTile, b: PortTile) => distance(parseHexKey(a.dock), parseHexKey(b.dock));
/** Tiles as drawn (not turned) look best: preferred when the choice is otherwise equal. */
const tilt = (t: PortTile) => (t.turn === 0 ? 0 : 1);

/** Choose `count` port tiles for a layout. The same board, count, layout and seed always give the same tiles. */
export function choosePorts(board: GameMap, count: number, layout: PortLayout, seed: number): PortTile[] {
  const all = portTiles(board);
  const rng = new Rng(seed);
  const pool = rng.shuffle(all);
  // Grow a set from each starting tile, adding each time the tile that best suits the layout; keep the best set.
  const grow = (first: PortTile): PortTile[] => {
    const chosen = [first];
    while (chosen.length < count) {
      const options = pool.filter((t) => fits(chosen, t));
      if (!options.length) break;
      const score = (t: PortTile) => {
        const ds = chosen.map((c) => dist(c, t));
        // opposite: as far as possible from the nearest; near: as close as possible to the farthest.
        return layout === 'opposite' ? -Math.min(...ds) * 2 + tilt(t) : layout === 'near' ? Math.max(...ds) * 2 + tilt(t) : 0;
      };
      chosen.push(options.reduce((best, t) => (score(t) < score(best) ? t : best)));
    }
    return chosen;
  };
  if (layout === 'random') {
    for (const first of pool) {
      const set = grow(first);
      if (set.length === count) return set;
    }
  } else {
    let best: PortTile[] | undefined;
    let bestScore = Infinity;
    for (const first of pool) {
      const set = grow(first);
      if (set.length < count) continue;
      const ds = set.flatMap((a, i) => set.slice(i + 1).map((b) => dist(a, b)));
      const spread = ds.length ? (layout === 'opposite' ? -Math.min(...ds) : Math.max(...ds)) : 0;
      // A tile laid as drawn is worth a little spread: e.g. two ports 17 apart as drawn beat 18 apart with one turned.
      const value = spread * 2 + set.reduce((n, t) => n + tilt(t), 0) * 3;
      if (value < bestScore) [best, bestScore] = [set, value];
    }
    if (best) return best;
  }
  throw new Error(`There's no room for ${count} port tiles ${MIN_PORT_DISTANCE} hexes apart round ${board.id}`);
}

/** The board with its port tiles added: dock sea, castle beach, town cliffs. */
export function withPorts(board: GameMap, tiles: readonly PortTile[]): GameMap {
  const hexes: Record<string, MapHex> = { ...board.hexes };
  for (const t of tiles) {
    hexes[t.dock] = { terrain: 'sea' };
    hexes[t.beach] = { terrain: 'beach' };
    for (const h of t.town) hexes[h] = { terrain: 'cliff' };
  }
  return { ...board, hexes, portTiles: tiles.map((t) => ({ dock: t.dock, turn: t.turn, mirrored: t.mirrored })) };
}
