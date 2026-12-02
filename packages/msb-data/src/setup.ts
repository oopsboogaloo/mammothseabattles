/**
 * A ready-made game setup for the hot-seat prototype: the real card decks and a map (implementation plan P7).
 */

import { distance, hexKey, neighbor, type Direction, type Hex } from '@msb/hex';
import type { GameMap, GameSetup } from '@msb/msb-rules';
import { parseHexKey } from '@msb/msb-rules';
import { commandCards, weatherCards } from './cards';
import { TEST_MAP, TEST_MAP_PORTS } from './test-map';
import { BOARD_1 } from './board-1';
import { choosePorts, withPorts, type PortLayout } from './ports';

export interface PrototypePlayer {
  readonly name: string;
  /** Defaults to facing into the map. */
  readonly heading?: Direction;
}

/** Ships per team in the prototype (designer, v0.157: 2; v0.161: up to 4). */
export type TeamSize = 1 | 2 | 3 | 4;
export const TEAM_SIZES: readonly TeamSize[] = [1, 2, 3, 4];

export interface SetupOptions {
  /** Where the port tiles go, on boards that lay them for each game (designer, v0.157). Default: opposite. */
  readonly ports?: PortLayout;
  /** Ships per team (rules §8.6, §8.7): 2–4 = teams of that many, listed together. Default 1. */
  readonly teamSize?: TeamSize;
}

/** A team's port for the game: its dock (home port), and the way out onto the map. */
interface Port {
  readonly dock: string;
  readonly heading: Direction;
}

/** Each test-map port's heading, pointing into the map (west port faces east, …). */
const INTO_MAP: readonly Direction[] = [2, 4, 3, 0];

/** The maps the prototype can play: how many teams they take, and the map with its ports for a game. */
export const PROTOTYPE_MAPS: Readonly<
  Record<string, { name: string; maxTeams: number; layouts: boolean; build: (teams: number, layout: PortLayout, seed: number) => { map: GameMap; ports: Port[] } }>
> = {
  // Board 1 is the play-test board (designer); its port tiles are laid round it for each game.
  'board-1': {
    name: 'Board 1',
    maxTeams: 4,
    layouts: true,
    build: (teams, layout, seed) => {
      const tiles = choosePorts(BOARD_1, teams, layout, seed);
      return { map: withPorts(BOARD_1, tiles), ports: tiles.map((t) => ({ dock: t.dock, heading: t.heading })) };
    },
  },
  'test-map': {
    name: 'Test map',
    maxTeams: 4,
    layouts: false,
    build: (teams) => ({ map: TEST_MAP, ports: TEST_MAP_PORTS.slice(0, teams).map((dock, i) => ({ dock, heading: INTO_MAP[i] as Direction })) }),
  },
};

/** At most 8 ships (rules §8.7). */
export const MAX_SHIPS = 8;

/**
 * Where a team's ships start (rules §4 step 1 ❓): the first in its port, the second in the hex in front of it, any others in the
 * nearest open sea to the port (no land, current, whirlpool, wreck or spawn point; nearest the front hex first on a tie), never a
 * hex another ship starts in.
 */
function startHexes(map: GameMap, port: Port, count: number, taken: Set<string>): Hex[] {
  const dock = parseHexKey(port.dock);
  const front = neighbor(dock, port.heading);
  const starts = [dock, front].slice(0, count);
  // The wrecks in this game (prototypeSetup keeps one per ship) and the spawn points: both prototype maps have them.
  const tokens = new Set([...(map.startWrecks as readonly string[]), ...Object.values(map.spawnPoints as Record<string, string>), ...starts.map(hexKey)]);
  const open = Object.entries(map.hexes)
    .filter(([k, x]) => x.terrain === 'sea' && !x.current && x.whirlpool === undefined && !tokens.has(k) && !taken.has(k))
    .map(([k]) => parseHexKey(k))
    .sort((a, b) => distance(a, dock) - distance(b, dock) || distance(a, front) - distance(b, front) || hexKey(a).localeCompare(hexKey(b)));
  starts.push(...open.slice(0, count - starts.length));
  for (const h of starts.slice(2)) taken.add(hexKey(h));
  return starts;
}

/**
 * One ship per player; with `teamSize` 2–4 the players are listed team by team, each team sharing a home port (rules §8.6). A team's
 * ships start in and round its port (startHexes). 1 player alone is the Solo Challenge (rules §8.8). One starting wreck per ship
 * (rules §7.9), as many as the map has.
 */
export function prototypeSetup(players: readonly PrototypePlayer[], seed: number, mapId = 'test-map', options: SetupOptions = {}): GameSetup {
  const chosen = PROTOTYPE_MAPS[mapId];
  if (!chosen) throw new Error(`Unknown map ${mapId}`);
  const size = options.teamSize ?? 1;
  const teams = players.length / size;
  if (!TEAM_SIZES.includes(size)) throw new Error(`Teams of ${size} aren't possible: 1–4 ships per team`);
  if (!Number.isInteger(teams)) throw new Error(`Teams of ${size} need a multiple of ${size} ships`);
  if (size > 1 && teams < 2) throw new Error(`Teams of ${size} need at least 2 teams`);
  if (players.length < 1 || players.length > MAX_SHIPS || teams > chosen.maxTeams) {
    throw new Error(`${chosen.name} takes 1–${chosen.maxTeams} ${size === 1 ? 'players' : 'teams'} (at most ${MAX_SHIPS} ships)`);
  }
  const built = chosen.build(teams, options.ports ?? 'opposite', seed);
  const { ports } = built;
  // One starting wreck per ship (rules §7.9): the others aren't in this game, so ships may start there.
  const map: GameMap = { ...built.map, startWrecks: (built.map.startWrecks as readonly string[]).slice(0, players.length) };
  // Every team's port and the hex in front of it are kept for its own first two ships, before any team's others are placed.
  const taken = new Set<string>(ports.flatMap((p) => [p.dock, hexKey(neighbor(parseHexKey(p.dock), p.heading))]));
  const starts = ports.map((port) => startHexes(map, port, size, taken));
  return {
    seed,
    map,
    seats: players.map((p, i) => {
      const port = ports[Math.floor(i / size)] as Port;
      return {
        player: `P${i + 1}`,
        team: `T${Math.floor(i / size) + 1}`,
        name: p.name,
        // Where she starts (the team's home port is its first ship's, the port itself).
        homePort: (starts[Math.floor(i / size)] as Hex[])[i % size] as Hex,
        heading: p.heading ?? port.heading,
      };
    }),
    commandCards: commandCards(),
    weatherCards: weatherCards(),
  };
}
