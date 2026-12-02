import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Rng, type LogEntry } from '@msb/engine';
import { distance, hexKey, neighbor } from '@msb/hex';
import { BOARD_1, MIN_PORT_DISTANCE, PROTOTYPE_MAPS, choosePorts, portTiles, prototypeSetup, withPorts } from '@msb/msb-data';
import { DEFAULT_CONFIG, auditGame, createGame, newGame, parseHexKey, randomAction, validateMap, type Action, type GameSetup } from '@msb/msb-rules';

const hexes = BOARD_1.hexes;
const terrainCount = (t: string) => Object.values(hexes).filter((h) => h.terrain === t).length;
const d = (a: string, b: string) => distance(parseHexKey(a), parseHexKey(b));

/** A random game played for a few turns; the game log's checks must find nothing wrong. */
function playRandom(setup: GameSetup, seed: number, turns = 12) {
  const game = createGame();
  let state = newGame(setup);
  const rng = new Rng(seed);
  const log: LogEntry<Action>[] = [];
  for (let steps = 0; state.phase !== 'over' && state.turn <= turns && steps < 8000; steps++) {
    const player = state.phase === 'resolving' ? (state.pending as { player: string }).player : setup.seats.find((s) => !state.ready.includes(s.player))!.player;
    const action = randomAction(game, state, player, rng)!;
    log.push({ player, action });
    state = game.apply(state, player, action).state;
  }
  expect(auditGame(setup, log, DEFAULT_CONFIG).problems).toEqual([]);
  return state;
}

describe('board 1 (the designer\'s two-lobe board)', () => {
  it('is a valid map: 122 hexes; whirlpools and caves in pairs; sand bars on edges between two board hexes', () => {
    expect(() => validateMap(BOARD_1)).not.toThrow();
    expect(Object.keys(hexes)).toHaveLength(122);
    expect({
      beach: terrainCount('beach'),
      cliff: terrainCount('cliff'),
      sandbank: terrainCount('sandbank'),
      underwaterReef: terrainCount('underwaterReef'),
      deathReef: terrainCount('deathReef'),
    }).toEqual({ beach: 13, cliff: 9, sandbank: 4, underwaterReef: 5, deathReef: 4 });
    expect(Object.values(hexes).flatMap((h) => (h.whirlpool ? [h.whirlpool] : [])).sort()).toEqual([1, 1, 6, 6]);
    expect(BOARD_1.sandBars).toHaveLength(4);
    for (const e of BOARD_1.sandBars ?? []) {
      expect(hexes[e.hex]).toBeDefined();
      expect(hexes[hexKey(neighbor(parseHexKey(e.hex), e.side))]).toBeDefined();
    }
  });

  it('every current carries a ship to a neighbouring hex on the map, and every rotor stays on it', () => {
    for (const [key, h] of Object.entries(hexes)) {
      if (h.current?.kind !== 'flow') continue;
      expect(hexes[h.current.to], `${key} → ${h.current.to}`).toBeDefined();
      expect(d(key, h.current.to)).toBe(1);
    }
    for (const rotor of BOARD_1.rotors ?? []) for (const [a, b] of Object.entries(rotor.moves)) expect(d(a, b)).toBe(1);
  });

  it('spawn points and wrecks are on open sea', () => {
    for (const key of [...Object.values(BOARD_1.spawnPoints ?? {}), ...(BOARD_1.startWrecks ?? [])]) {
      expect(hexes[key]).toMatchObject({ terrain: 'sea' });
      expect(hexes[key]!.current).toBeUndefined();
    }
    expect(BOARD_1.startWrecks).toHaveLength(8);
  });

  it("matches the printed art's hex grid", () => {
    const art = JSON.parse(readFileSync(new URL('../../client/public/art/maps/board-1.json', import.meta.url), 'utf8')) as { hexes: [number, number][] };
    const fromArt = art.hexes.map(([c, r]) => `${c},${r - (c - (c & 1)) / 2}`).sort();
    expect(fromArt).toEqual(Object.keys(hexes).sort());
  });
});

describe('port tiles round board 1 (rules §3.1.1; layouts, designer v0.157)', () => {
  it('a tile fits off the board, touching it with its dock and beach, its dock opening onto open sea', () => {
    const tiles = portTiles(BOARD_1);
    expect(tiles.length).toBeGreaterThan(20);
    // With no wrecks or spawn points to keep clear, at least as many tiles fit.
    expect(portTiles({ id: BOARD_1.id, hexes: BOARD_1.hexes }).length).toBeGreaterThanOrEqual(tiles.length);
    const touches = (k: string) => [0, 1, 2, 3, 4, 5].some((dir) => hexes[hexKey(neighbor(parseHexKey(k), dir as 0))] !== undefined);
    for (const t of tiles) {
      for (const h of [t.dock, t.beach, ...t.town]) expect(hexes[h]).toBeUndefined();
      expect(touches(t.dock) && touches(t.beach)).toBe(true);
      expect(t.town.some(touches)).toBe(false);
      expect(BOARD_1.startWrecks).not.toContain(t.front);
      expect(Object.values(BOARD_1.spawnPoints ?? {})).not.toContain(t.front);
      expect(hexes[t.front]).toMatchObject({ terrain: 'sea' });
      expect(d(t.dock, t.front)).toBe(1);
    }
  });

  it('every layout keeps docks 3+ hexes apart and tiles apart, for 1–4 teams; opposite pulls apart, near draws together', () => {
    for (const layout of ['opposite', 'near', 'random'] as const) {
      for (const n of [1, 2, 3, 4]) {
        for (const seed of [1, 2, 3]) {
          const set = choosePorts(BOARD_1, n, layout, seed);
          expect(set).toHaveLength(n);
          const all = set.flatMap((t) => [t.dock, t.beach, ...t.town]);
          expect(new Set(all).size).toBe(all.length);
          for (const [i, a] of set.entries()) for (const b of set.slice(i + 1)) expect(d(a.dock, b.dock)).toBeGreaterThanOrEqual(MIN_PORT_DISTANCE);
        }
      }
    }
    const spread = (layout: 'opposite' | 'near') => {
      const [a, b] = choosePorts(BOARD_1, 2, layout, 1);
      return d(a!.dock, b!.dock);
    };
    expect(spread('opposite')).toBe(17);
    expect(spread('near')).toBe(MIN_PORT_DISTANCE);
    // Two opposite ports are the west and east docks the board was first laid out with, the tiles as drawn.
    expect(choosePorts(BOARD_1, 2, 'opposite', 5).map((t) => [t.dock, t.turn, t.mirrored]).sort()).toEqual([['1,2', 0, true], ['15,5', 0, false]]);
    // The same seed gives the same random layout; another seed may not.
    expect(choosePorts(BOARD_1, 3, 'random', 9)).toEqual(choosePorts(BOARD_1, 3, 'random', 9));
    expect(() => choosePorts(BOARD_1, 30, 'random', 1)).toThrow('no room for 30 port tiles');
    expect(() => choosePorts(BOARD_1, 30, 'near', 1)).toThrow('no room');
  });

  it('withPorts adds the dock (sea), castle beach and town (cliff), and records where the tiles go', () => {
    const tiles = choosePorts(BOARD_1, 2, 'opposite', 1);
    const map = withPorts(BOARD_1, tiles);
    expect(Object.keys(map.hexes)).toHaveLength(130);
    expect(() => validateMap(map)).not.toThrow();
    for (const t of tiles) {
      expect(map.hexes[t.dock]).toEqual({ terrain: 'sea' });
      expect(map.hexes[t.beach]).toEqual({ terrain: 'beach' });
      for (const h of t.town) expect(map.hexes[h]).toEqual({ terrain: 'cliff' });
    }
    expect(map.portTiles).toEqual(tiles.map((t) => ({ dock: t.dock, turn: t.turn, mirrored: t.mirrored })));
  });
});

describe('prototype setups on board 1', () => {
  it('1–4 players, one port each; too many players or an odd team is refused', () => {
    for (const n of [1, 2, 3, 4]) {
      const setup = prototypeSetup(Array.from({ length: n }, (_, i) => ({ name: `P${i}` })), 3, 'board-1', { ports: 'random' });
      expect(new Set(setup.seats.map((s) => s.team)).size).toBe(n);
      expect(setup.map.portTiles).toHaveLength(n);
      expect(setup.map.startWrecks).toHaveLength(n);
    }
    expect(PROTOTYPE_MAPS['board-1']!.maxTeams).toBe(4);
    expect(() => prototypeSetup(Array(5).fill({ name: 'x' }), 1, 'board-1')).toThrow('1–4 players');
    expect(() => prototypeSetup(Array(3).fill({ name: 'x' }), 1, 'board-1', { teamSize: 2 })).toThrow('multiple of 2');
    expect(() => prototypeSetup(Array(6).fill({ name: 'x' }), 1, 'board-1', { teamSize: 5 as 4 })).toThrow('1–4 ships per team');
    expect(() => prototypeSetup(Array(4).fill({ name: 'x' }), 1, 'board-1', { teamSize: 4 })).toThrow('Teams of 4 need at least 2 teams');
    expect(() => prototypeSetup(Array(2).fill({ name: 'x' }), 1, 'board-1', { teamSize: 2 })).toThrow('at least 2 teams');
    // The test map has a wreck for every ship too.
    expect(prototypeSetup(Array(8).fill({ name: 'x' }), 1, 'test-map', { teamSize: 2 }).map.startWrecks).toHaveLength(8);
    expect(() => prototypeSetup(Array(10).fill({ name: 'x' }), 1, 'board-1', { teamSize: 2 })).toThrow('at most 8 ships');
    expect(() => prototypeSetup([{ name: 'x' }], 1, 'nowhere')).toThrow('Unknown map');
  });

  it('teams of two (rules §8.6): a shared port; the first ship starts in it, the second in front of it', () => {
    const setup = prototypeSetup(Array.from({ length: 8 }, (_, i) => ({ name: `S${i}` })), 4, 'board-1', { teamSize: 2, ports: 'near' });
    expect(setup.seats.map((s) => s.team)).toEqual(['T1', 'T1', 'T2', 'T2', 'T3', 'T3', 'T4', 'T4']);
    const state = newGame(setup);
    for (const t of Object.values(state.teams)) {
      const [a, b] = t.players.map((p) => state.ships[`${p}-ship`]!);
      expect(a!.pos).toEqual(t.homePort);
      expect(b!.pos).toEqual(neighbor(t.homePort, a!.heading));
      expect(setup.map.hexes[hexKey(b!.pos)]).toMatchObject({ terrain: 'sea' });
    }
    expect(state.wrecks).toHaveLength(8);
  });

  it('teams of three and four (v0.161): the others start in the nearest open sea to the port, never sharing a hex', () => {
    for (const map of ['board-1', 'test-map'])
      for (const size of [3, 4] as const)
        for (const ports of ['opposite', 'near', 'random'] as const) {
          const setup = prototypeSetup(Array.from({ length: 2 * size }, (_, i) => ({ name: `S${i}` })), 7, map, { teamSize: size, ports });
          const starts = setup.seats.map((x) => hexKey(x.homePort));
          expect(new Set(starts).size).toBe(starts.length);
          const docks = setup.seats.filter((_, i) => i % size === 0).map((x) => x.homePort);
          setup.seats.forEach((seat, i) => {
            const k = hexKey(seat.homePort);
            const dock = docks[Math.floor(i / size)]!;
            expect(setup.map.hexes[k]).toMatchObject({ terrain: 'sea' });
            if (i % size === 0) return;
            expect(setup.map.startWrecks).not.toContain(k);
            expect(Object.values(setup.map.spawnPoints ?? {})).not.toContain(k);
            expect(setup.map.hexes[k]!.current).toBeUndefined();
            expect(docks.map(hexKey)).not.toContain(k); // never in a port
            expect(d(hexKey(dock), k)).toBeLessThanOrEqual(i % size === 1 ? 1 : 3);
            if (i % size === 1) return;
            // The nearest open sea: no hex closer to the port could have been used (open sea, and no ship starts there).
            const open = Object.entries(setup.map.hexes).filter(
              ([h, x]) =>
                x.terrain === 'sea' && !x.current && x.whirlpool === undefined && !setup.map.startWrecks!.includes(h) && !Object.values(setup.map.spawnPoints!).includes(h),
            );
            const free = open.map(([h]) => h).filter((h) => !starts.includes(h));
            expect(free.some((h) => d(hexKey(dock), h) < d(hexKey(dock), k))).toBe(false);
          });
          expect(newGame(setup).wrecks).toHaveLength(2 * size);
        }
  });

  it("one team's extra ships never take another team's port or front hex (seeds that once clashed)", () => {
    for (const seed of [118, 211, 218]) {
      const setup = prototypeSetup(Array(8).fill({ name: 'x' }), seed, 'board-1', { teamSize: 4, ports: 'random' });
      const starts = setup.seats.map((x) => hexKey(x.homePort));
      expect(new Set(starts).size).toBe(8);
      expect(() => newGame(setup)).not.toThrow();
    }
  });

  it('random games play cleanly: two players, and four teams of two', () => {
    for (const seed of [1, 2]) playRandom(prototypeSetup([{ name: 'A' }, { name: 'B' }], seed, 'board-1'), seed);
    playRandom(prototypeSetup(Array.from({ length: 8 }, (_, i) => ({ name: `S${i}` })), 3, 'board-1', { teamSize: 2, ports: 'random' }), 3, 6);
    playRandom(prototypeSetup(Array.from({ length: 8 }, (_, i) => ({ name: `S${i}` })), 5, 'board-1', { teamSize: 4, ports: 'near' }), 5, 6);
  }, 120_000);
});
