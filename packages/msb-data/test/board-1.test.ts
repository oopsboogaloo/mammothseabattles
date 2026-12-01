import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Rng } from '@msb/engine';
import { distance } from '@msb/hex';
import { BOARD_1, BOARD_1_PORTS, PROTOTYPE_MAPS, prototypeSetup } from '@msb/msb-data';
import { DEFAULT_CONFIG, auditGame, createGame, newGame, parseHexKey, randomAction, validateMap, type Action } from '@msb/msb-rules';
import type { LogEntry } from '@msb/engine';

const hexes = BOARD_1.hexes;
const terrainCount = (t: string) => Object.values(hexes).filter((h) => h.terrain === t).length;

describe('board 1 (the designer\'s two-lobe board with two port cards)', () => {
  it('is a valid map: 122 board hexes and two 4-hex port cards; whirlpools and caves in pairs', () => {
    expect(() => validateMap(BOARD_1)).not.toThrow();
    expect(Object.keys(hexes)).toHaveLength(130);
    expect({
      beach: terrainCount('beach'),
      cliff: terrainCount('cliff'),
      sandbank: terrainCount('sandbank'),
      underwaterReef: terrainCount('underwaterReef'),
      deathReef: terrainCount('deathReef'),
    }).toEqual({ beach: 15, cliff: 13, sandbank: 4, underwaterReef: 5, deathReef: 4 });
    const pools = Object.values(hexes).flatMap((h) => (h.whirlpool ? [h.whirlpool] : [])).sort();
    expect(pools).toEqual([1, 1, 6, 6]);
  });

  it('every current carries a ship to a neighbouring hex on the map, and every rotor stays on it', () => {
    for (const [key, h] of Object.entries(hexes)) {
      if (h.current?.kind !== 'flow') continue;
      expect(hexes[h.current.to], `${key} → ${h.current.to}`).toBeDefined();
      expect(distance(parseHexKey(key), parseHexKey(h.current.to))).toBe(1);
    }
    for (const rotor of BOARD_1.rotors ?? []) for (const [a, b] of Object.entries(rotor.moves)) expect(distance(parseHexKey(a), parseHexKey(b))).toBe(1);
  });

  it('home ports are sea docks next to open sea; spawn points and wrecks are on open sea', () => {
    for (const port of BOARD_1_PORTS) {
      expect(hexes[port]?.terrain).toBe('sea');
      const seaNext = Object.keys(hexes).filter((k) => distance(parseHexKey(k), parseHexKey(port)) === 1 && hexes[k]!.terrain === 'sea');
      expect(seaNext.length).toBeGreaterThanOrEqual(2);
    }
    for (const key of [...Object.values(BOARD_1.spawnPoints ?? {}), ...(BOARD_1.startWrecks ?? [])]) {
      expect(hexes[key]).toMatchObject({ terrain: 'sea' });
      expect(hexes[key]!.current).toBeUndefined();
    }
  });

  it('matches the printed art\'s hex grid', () => {
    const art = JSON.parse(readFileSync(new URL('../../client/public/art/maps/board-1.json', import.meta.url), 'utf8')) as { hexes: [number, number][] };
    const fromArt = art.hexes.map(([c, r]) => `${c},${r - (c - (c & 1)) / 2}`).sort();
    expect(fromArt).toEqual(Object.keys(hexes).sort());
  });

  it('sets up 1–2 players at the two ports; random games play cleanly', () => {
    expect(PROTOTYPE_MAPS['board-1']!.name).toContain('1–2');
    expect(() => prototypeSetup(Array(3).fill({ name: 'x' }), 1, 'board-1')).toThrow('1–2 players');
    expect(() => prototypeSetup([{ name: 'x' }], 1, 'nowhere')).toThrow('Unknown map');
    const game = createGame();
    for (const seed of [1, 2, 3]) {
      const setup = prototypeSetup([{ name: 'A' }, { name: 'B' }], seed, 'board-1');
      expect(setup.seats.map((s) => s.heading)).toEqual([1, 5]);
      let state = newGame(setup);
      expect(state.wrecks).toHaveLength(2);
      const rng = new Rng(seed);
      const log: LogEntry<Action>[] = [];
      for (let steps = 0; state.phase !== 'over' && state.turn <= 15 && steps < 5000; steps++) {
        const player = state.phase === 'resolving' ? (state.pending as { player: string }).player : setup.seats.find((s) => !state.ready.includes(s.player))!.player;
        const action = randomAction(game, state, player, rng)!;
        log.push({ player, action });
        state = game.apply(state, player, action).state;
      }
      expect(auditGame(setup, log, DEFAULT_CONFIG).problems).toEqual([]);
    }
  }, 60_000);
});
