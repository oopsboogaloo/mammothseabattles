/**
 * Board 1: the designer's two-lobe board (122 hexes), with a 4-hex port card on the east edge and a mirrored copy on the west
 * edge, for 1–2 players. The printed art is packages/client/public/art/maps/board-1.webp (built by tools/build-board-1.py).
 *
 * Hexes are written here as the printed board's (column, row), flat-topped odd-q offset as in the art's grid (column 0 = the
 * board's west edge, row 0 = its top). The port columns sit outside it (−2, −1 west; 13, 14 east). Each is shifted two columns
 * right for the rules' axial keys, so every column is ≥ 0 (two columns keep the odd/even pattern).
 *
 * The arrows and their turns are read from the art. Turns are in hex sides, + = clockwise; the art marks them with a circled number.
 */

import { hex, hexKey, type Direction } from '@msb/hex';
import type { Current, GameMap, MapHex, Rotor, Terrain } from '@msb/msb-rules';

const SHIFT = 2;
/** The rules' hex key of the printed board's (column, row). */
const o = (col: number, row: number): string => {
  const q = col + SHIFT;
  return hexKey(hex(q, row - (q - (q & 1)) / 2));
};

/** The printed board's hexes: column → first and last row. */
const COLUMNS: readonly [number, number, number][] = [
  [0, 2, 6], [1, 1, 6], [2, 1, 7], [3, 0, 7], [4, 0, 13], [5, 0, 13], [6, 1, 14],
  [7, 1, 14], [8, 2, 15], [9, 7, 14], [10, 8, 14], [11, 8, 13], [12, 9, 13],
];

const TERRAIN: Readonly<Record<string, Terrain>> = {
  // Islands with sandy shores, and the port cards' castle beach.
  ...Object.fromEntries(
    [[3, 0], [1, 2], [7, 3], [0, 5], [0, 6], [6, 6], [9, 8], [5, 9], [12, 10], [8, 14], [9, 13], [10, 13], [11, 12], [-1, 3], [13, 13]].map(
      ([c, r]) => [o(c!, r!), 'beach' as Terrain],
    ),
  ),
  // Islands ringed by cliffs, and the port towns.
  ...Object.fromEntries(
    [[6, 2], [3, 4], [3, 6], [9, 7], [11, 9], [7, 12], [5, 12], [4, 13], [5, 13], [-2, 2], [-2, 3], [14, 12], [14, 13]].map(
      ([c, r]) => [o(c!, r!), 'cliff' as Terrain],
    ),
  ),
  ...Object.fromEntries([[1, 1], [5, 3], [4, 8], [7, 10]].map(([c, r]) => [o(c!, r!), 'sandbank' as Terrain])),
  ...Object.fromEntries([[5, 1], [2, 5], [6, 5], [8, 9], [4, 10]].map(([c, r]) => [o(c!, r!), 'underwaterReef' as Terrain])),
  ...Object.fromEntries([[4, 2], [7, 4], [7, 7], [6, 11]].map(([c, r]) => [o(c!, r!), 'deathReef' as Terrain])),
};

const flow = (to: string, turn = 0): Current => ({ kind: 'flow', to, turn, strength: 1 });
const eddy = (turn: number): Current => ({ kind: 'eddy', turn, strength: 1 });

const FEATURES: Readonly<Record<string, Omit<MapHex, 'terrain'>>> = {
  [o(7, 2)]: { whirlpool: 1 },
  [o(12, 11)]: { whirlpool: 1 },
  [o(1, 6)]: { whirlpool: 6 },
  [o(4, 11)]: { whirlpool: 6 },
  // North-east "river" into the death reef at (4,2).
  [o(0, 4)]: { current: flow(o(1, 3)) },
  [o(1, 3)]: { current: flow(o(2, 3)) },
  [o(2, 3)]: { current: flow(o(3, 2)) },
  [o(3, 2)]: { current: flow(o(4, 2)) },
  // Clockwise gyre round the cave island (3,4): each arrow turns a ship 60° clockwise.
  [o(4, 5)]: { current: flow(o(3, 5), 1) },
  [o(3, 5)]: { current: flow(o(2, 5), 1) },
  [o(2, 5)]: { current: flow(o(2, 4), 1) },
  [o(2, 4)]: { current: flow(o(3, 3), 1) },
  // North-west, past the sandbank.
  [o(6, 5)]: { current: flow(o(5, 4)) },
  [o(5, 4)]: { current: flow(o(4, 4)) },
  [o(8, 4)]: { current: flow(o(7, 4)) },
  [o(6, 7)]: { current: flow(o(6, 8)) },
  // Anticlockwise bend round the west of the island at (5,9): 60° anticlockwise each.
  [o(5, 8)]: { current: flow(o(4, 9), -1) },
  [o(4, 9)]: { current: flow(o(4, 10), -1) },
  // North "river" up the middle of the south lobe, then into the death reef at (7,7).
  [o(8, 11)]: { current: flow(o(8, 10)) },
  [o(8, 10)]: { current: flow(o(8, 9)) },
  [o(8, 9)]: { current: flow(o(8, 8)) },
  [o(8, 8)]: { current: flow(o(7, 7)) },
  [o(10, 10)]: { current: flow(o(9, 10)) },
  [o(11, 10)]: { current: flow(o(11, 11)) },
  [o(5, 11)]: { current: flow(o(6, 12)) },
  // Dashed eddies (60°).
  [o(5, 5)]: { current: eddy(1) },
  [o(8, 7)]: { current: eddy(-1) },
  [o(9, 12)]: { current: eddy(1) },
};

const ROTORS: readonly Rotor[] = [
  // The 3-hex ring round the corner of (6,14), (7,13) and (7,14): clockwise, 120° (marked 2).
  { moves: { [o(6, 14)]: o(7, 13), [o(7, 13)]: o(7, 14), [o(7, 14)]: o(6, 14) }, turn: 2, strength: 1 },
  // The maelstrom: the triple ring round the corner of (7,5), (8,5) and (8,6), anticlockwise, marked 3 (180°).
  // ❓ How it acts isn't settled (rules §6.6, Q20): for now a single-step 3-hex rotor turning 180°.
  { moves: { [o(7, 5)]: o(8, 6), [o(8, 6)]: o(8, 5), [o(8, 5)]: o(7, 5) }, turn: -3, strength: 1 },
];

function buildHexes(): Record<string, MapHex> {
  const hexes: Record<string, MapHex> = {};
  const add = (c: number, r: number) => {
    const key = o(c, r);
    hexes[key] = { terrain: TERRAIN[key] ?? 'sea', ...FEATURES[key] };
  };
  for (const [c, first, last] of COLUMNS) for (let r = first; r <= last; r++) add(c, r);
  // The port cards: dock (sea, the home port) and castle beach in the column next to the board, the town beyond.
  for (const [c, r] of [[-1, 2], [-1, 3], [-2, 2], [-2, 3], [13, 12], [13, 13], [14, 12], [14, 13]] as const) add(c, r);
  return hexes;
}

/** Home ports, in seat order: the west dock, then the east dock. */
export const BOARD_1_PORTS: readonly string[] = [o(-1, 2), o(13, 12)];
/** Each port's starting heading, out of the dock towards the board: north-east (west port), north-west (east port). */
export const BOARD_1_HEADINGS: readonly Direction[] = [1, 5];

export const BOARD_1: GameMap = {
  id: 'board-1',
  hexes: buildHexes(),
  caves: [
    // Cave A: in the south face of the island at (3,4), and in the south-east face of the island at (9,7).
    { hex: o(3, 4), side: 3, letter: 'A' },
    { hex: o(9, 7), side: 2, letter: 'A' },
  ],
  rotors: ROTORS,
  // Spawn points are tokens placed for each game (rules §8.2.1): a spread across open sea for now.
  spawnPoints: {
    '1': o(2, 2),
    '2': o(6, 3),
    '3': o(1, 5),
    '4': o(4, 6),
    '5': o(9, 9),
    '6': o(6, 9),
    '7': o(10, 11),
    '8': o(6, 13),
    '9': o(10, 8),
  },
  startWrecks: [o(4, 7), o(9, 11)],
};
