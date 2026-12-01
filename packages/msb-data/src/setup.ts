/**
 * A ready-made game setup for the hot-seat prototype: the real card decks and a map (implementation plan P7).
 */

import { neighbor, type Direction } from '@msb/hex';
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

export interface SetupOptions {
  /** Where the port tiles go, on boards that lay them for each game (designer, v0.157). Default: opposite. */
  readonly ports?: PortLayout;
  /** Ships per team (rules §8.6, §8.7): 2 = teams of two, listed in pairs. Default 1. */
  readonly teamSize?: 1 | 2;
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
 * One ship per player; with `teamSize` 2 the players are listed in pairs, each pair a team sharing a home port (rules §8.6). A team's
 * first ship starts in its port, the second in the hex in front of it. 1 player alone is the Solo Challenge (rules §8.8). One
 * starting wreck per ship (rules §7.9), as many as the map has.
 */
export function prototypeSetup(players: readonly PrototypePlayer[], seed: number, mapId = 'test-map', options: SetupOptions = {}): GameSetup {
  const chosen = PROTOTYPE_MAPS[mapId];
  if (!chosen) throw new Error(`Unknown map ${mapId}`);
  const size = options.teamSize ?? 1;
  const teams = players.length / size;
  if (!Number.isInteger(teams)) throw new Error(`Teams of ${size} need an even number of ships`);
  if (size > 1 && teams < 2) throw new Error('Teams of two need at least 2 teams');
  if (players.length < 1 || players.length > MAX_SHIPS || teams > chosen.maxTeams) {
    throw new Error(`${chosen.name} takes 1–${chosen.maxTeams} ${size === 1 ? 'players' : 'teams'} (at most ${MAX_SHIPS} ships)`);
  }
  const { map, ports } = chosen.build(teams, options.ports ?? 'opposite', seed);
  return {
    seed,
    map: { ...map, startWrecks: (map.startWrecks as readonly string[]).slice(0, players.length) },
    seats: players.map((p, i) => {
      const port = ports[Math.floor(i / size)] as Port;
      const dock = parseHexKey(port.dock);
      return {
        player: `P${i + 1}`,
        team: `T${Math.floor(i / size) + 1}`,
        name: p.name,
        // The team's second ship starts in front of the port (the team's home port is its first ship's).
        homePort: i % size === 0 ? dock : neighbor(dock, port.heading),
        heading: p.heading ?? port.heading,
      };
    }),
    commandCards: commandCards(),
    weatherCards: weatherCards(),
  };
}
