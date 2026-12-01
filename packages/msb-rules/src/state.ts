/**
 * Game state (engineering design §3). Plain JSON only: no classes, Maps, Sets or functions,
 * so a state can be saved, sent over a network and compared in tests.
 *
 * Teams, players and ships are separate from the start (NFR-13): a team has 1+ players,
 * a player commands 1–2 ships, and rules that count use ships.
 */

import type { Direction, Hex } from '@msb/hex';
import type { PendingDecision, ResolutionRecord } from '@msb/engine';
import type { CommandCard } from './cards';
import type { SailLevel } from './sailing';
import type { WeatherBoard, WeatherCard } from './weather';
import type { CrewMember } from './shipboard';

export type TeamId = string;
export type PlayerId = string;
export type ShipId = string;

/** Rules §3.2.0. Land and sea are one field, so a hex can never be both. */
export type Terrain =
  | 'sea'
  | 'cliff'
  | 'beach'
  | 'sandbank'
  | 'underwaterReef'
  | 'deathReef'
  | 'roughWater'
  | 'storm';

export interface MapHex {
  readonly terrain: Terrain;
  /** Whirlpool portal number; paired with the other hex of the same number (rules §3.2.1). */
  readonly whirlpool?: number;
  /** Fog bank (rules §7.1): no firing from, into or through it. */
  readonly fog?: boolean;
  /** A current starting in this hex (rules §6.6). Rotors are listed on the map instead. */
  readonly current?: Current;
}

/** Arrows: 1 = single, 2 = double, 3 = triple (rules §6.6: they act in 1, 2 or 3 of the sub-steps). */
export type CurrentStrength = 1 | 2 | 3;

/**
 * A current (rules §6.6; engineering design §7.1). Turns are in hex sides, + = clockwise.
 * - flow: carries the ship to `to` (usually the next hex; it may be further away, example 8) and turns her by `turn`
 *   (0 straight, ±1 curved).
 * - eddy: turns her in place by `turn` (±1, ±2 or 3).
 */
export type Current =
  | { readonly kind: 'flow'; readonly to: string; readonly turn: number; readonly strength: CurrentStrength }
  | { readonly kind: 'eddy'; readonly turn: number; readonly strength: CurrentStrength };

/**
 * A rotor (rules §6.6 examples 3, 5 and 9): a ring of arrows round a point. Every ship on it moves to the hex the rotation takes
 * her to (`moves`: hex key → hex key) and turns by `turn`, all together.
 */
export interface Rotor {
  readonly moves: Readonly<Record<string, string>>;
  readonly turn: number;
  readonly strength: CurrentStrength;
}

/** A hex edge: the edge of `hex` (a hex key) on its `side`. */
export interface MapEdge {
  readonly hex: string;
  readonly side: Direction;
}

/** A sea cave mouth (rules §3.2.2): on the edge of an island hex, facing the sea hex on that side. Paired by letter. */
export interface MapCave extends MapEdge {
  readonly letter: string;
}

/** A map's rules content (engineering design §7.1). Grows with each rules step. */
export interface GameMap {
  readonly id: string;
  /** Keyed by `hexKey`. A hex not listed is off the map. */
  readonly hexes: Readonly<Record<string, MapHex>>;
  /** Wall reefs along hex edges (rules §3.2.0). */
  readonly wallReefs?: readonly MapEdge[];
  /** Sand bars along hex edges (rules §3.2.0, v0.157): like a sandbank, they block the edge except at High tide. */
  readonly sandBars?: readonly MapEdge[];
  readonly caves?: readonly MapCave[];
  readonly rotors?: readonly Rotor[];
  /** Shipwrecks placed when the map was built (rules §7.9: one per ship). */
  readonly startWrecks?: readonly string[];
  /**
   * Port tiles laid round the map for this game (rules §3.1.1, §8.2.4), for drawing: each tile's dock (its port hex), turned
   * `turn` × 60° clockwise from the art as drawn, and mirrored first if `mirrored`. Their hexes are in `hexes` like any other.
   */
  readonly portTiles?: readonly { readonly dock: string; readonly turn: number; readonly mirrored: boolean }[];
  /** Treasure spawn points (rules §8.2.1): spawn number → hex key. */
  readonly spawnPoints?: Readonly<Record<string, string>>;
}

export interface SeatSetup {
  readonly player: PlayerId;
  readonly team: TeamId;
  readonly name: string;
  /**
   * Where her ship starts, and the heading she starts with. A team's first seat starts in the team's home port (rules §8.2.4), which
   * the team takes from it; a teammate starts on a hex next to or near it (rules §4 step 1).
   */
  readonly homePort: Hex;
  readonly heading: Direction;
}

export interface GameSetup {
  readonly seed: number;
  readonly map: GameMap;
  /** One ship per seat for now; Fleets (2 ships per player) come later. */
  readonly seats: readonly SeatSetup[];
  /** The command deck (rules §5.1: one shared deck). Content from `msb-data`. */
  readonly commandCards: readonly CommandCard[];
  /** The weather deck (rules §3.5). Content from `msb-data`. */
  readonly weatherCards: readonly WeatherCard[];
}

export interface ShipCrew extends CrewMember {
  readonly captain: boolean;
}

export type ShipStatus = 'afloat' | 'sunk';

export interface Ship {
  id: ShipId;
  player: PlayerId;
  pos: Hex;
  heading: Direction;
  sail: SailLevel;
  status: ShipStatus;
  /** Damage markers, as slot keys (`sail1` … `action3`), rules §7.3. */
  blocked: string[];
  crew: ShipCrew[];
  /** Command card ids in hand (hidden from rivals). */
  hand: string[];
  /** Card id per slot key; cleared at the end of each turn. */
  program: Record<string, string>;
  /** Anchored this Part (rules §6.1): can't be moved by anything. */
  anchored: boolean;
  /** Stranded by the tide (rules §6.7): can't sail, steer or be moved; can still act; her hex stops other ships like beach. */
  stuck: boolean;
  /** Spending this turn refitting in port (rules §7.7): can't do anything. */
  refitting: boolean;
  /** Carrying a treasure (rules §8.2.2: at most 1). */
  carrying: boolean;
  /** Which treasure piece she carries (rules §3.7: all are worth the same; only the look differs). */
  cargo?: TreasureKind;
  /** Parts sailed at Full Sail in a Gale this turn: 1 DD each at Upkeep (rules §3.5). */
  galeParts: number;
}

export interface Team {
  id: TeamId;
  players: PlayerId[];
  homePort: Hex;
  /** Treasures scored (rules §8.2.4). */
  score: number;
  /** The pieces brought home, in order (rules §3.7). */
  hold: TreasureKind[];
}

export interface Player {
  id: PlayerId;
  team: TeamId;
  name: string;
  ships: ShipId[];
}

export type Phase = 'programming' | 'resolving' | 'over';

/** Treasure pieces (rules §3.7): small physical replicas that fit in the ship model's hold. All are worth the same. */
export type TreasureKind = 'rum' | 'diamond' | 'ruby' | 'pearl' | 'gold';
export const TREASURE_KINDS: readonly TreasureKind[] = ['gold', 'diamond', 'rum', 'ruby', 'pearl'];

export interface GameState {
  setup: GameSetup;
  rng: number;
  turn: number;
  phase: Phase;
  teams: Record<TeamId, Team>;
  players: Record<PlayerId, Player>;
  ships: Record<ShipId, Ship>;
  weather: WeatherBoard;
  /** Command deck, top first (rules §5.1). */
  deck: string[];
  /** Shipwreck tokens on the map, as hex keys (rules §7.9). */
  wrecks: string[];
  /** Treasure lying loose on the map, as hex keys (rules §8.2). Carried treasure is on the ship (`carrying`). */
  treasures: string[];
  /** Which piece lies on each treasure hex (rules §3.7). */
  treasureKinds: Record<string, TreasureKind>;
  /** Treasures spawned so far: the next piece is the next kind in turn (rules §3.7). */
  treasureSpawns: number;
  /** The treasure map deck: spawn point numbers, top first (rules §8.2.1). */
  treasureDeck: string[];
  /** Treasures scored this turn; one new treasure spawns for each at Upkeep (rules §8.2.1). */
  pendingSpawns: number;
  /** The winning team, once a team reaches the target (rules §8.2.5). */
  winner?: TeamId;
  /** Cards discarded down to the hand limit this turn; they join the used cards at the end of the turn. */
  discards: string[];
  /** 0 while programming; 1–3 = the Part being resolved. Cards in Parts up to this one are revealed (D6). */
  part: number;
  /** Players who have finished programming this turn. */
  ready: PlayerId[];
  /** Present only while a turn is being resolved (engineering design §5). */
  resolution?: ResolutionRecord<GameState>;
  /** The question resolution is waiting for (present with `resolution`). */
  pending?: PendingDecision<unknown>;
}
