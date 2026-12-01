/**
 * A ready-made game setup for the hot-seat prototype: the real card decks and the test map (implementation plan P7).
 */

import type { Direction } from '@msb/hex';
import type { GameSetup } from '@msb/msb-rules';
import { commandCards, weatherCards } from './cards';
import { parseHexKey } from '@msb/msb-rules';
import type { GameMap } from '@msb/msb-rules';
import { TEST_MAP, TEST_MAP_PORTS } from './test-map';
import { BOARD_1, BOARD_1_HEADINGS, BOARD_1_PORTS } from './board-1';

export interface PrototypePlayer {
  readonly name: string;
  /** Defaults to facing into the map. */
  readonly heading?: Direction;
}

/** Each port's default heading, pointing into the map (west port faces east, …). */
const INTO_MAP: readonly Direction[] = [2, 4, 3, 0];

/** The maps the prototype can play: the map, its home ports in seat order, and each port's starting heading. */
export const PROTOTYPE_MAPS: Readonly<Record<string, { name: string; map: GameMap; ports: readonly string[]; headings: readonly Direction[] }>> = {
  // Board 1 is the play-test board (designer); the test map stays for 3–4 players and for trying every feature.
  'board-1': { name: 'Board 1 (1–2 players)', map: BOARD_1, ports: BOARD_1_PORTS, headings: BOARD_1_HEADINGS },
  'test-map': { name: 'Test map (1–4 players)', map: TEST_MAP, ports: TEST_MAP_PORTS, headings: INTO_MAP },
};

/**
 * 1 player (the Solo Challenge, rules §8.8) up to one per port on the map, one ship each, each on her own team; one starting wreck
 * per ship (rules §7.9).
 */
export function prototypeSetup(players: readonly PrototypePlayer[], seed: number, mapId = 'test-map'): GameSetup {
  const chosen = PROTOTYPE_MAPS[mapId];
  if (!chosen) throw new Error(`Unknown map ${mapId}`);
  const { map, ports, headings } = chosen;
  if (players.length < 1 || players.length > ports.length) throw new Error(`${chosen.name} takes 1–${ports.length} players`);
  return {
    seed,
    map: { ...map, startWrecks: (map.startWrecks as readonly string[]).slice(0, players.length) },
    seats: players.map((p, i) => ({
      player: `P${i + 1}`,
      team: `T${i + 1}`,
      name: p.name,
      homePort: parseHexKey(ports[i] as string),
      heading: p.heading ?? (headings[i] as Direction),
    })),
    commandCards: commandCards(),
    weatherCards: weatherCards(),
  };
}
