/**
 * The Basic AI (engineering design §10): plan one turn by trying candidate programs in the real rules engine and scoring where
 * the ship ends up. It plays fair: before simulating it forgets what it couldn't know (rivals' cards, the dice to come).
 */

import type { PendingDecision, ResolutionContext } from '@msb/engine';
import { hex, hexKey, neighbor, type Direction, type Hex } from '@msb/hex';
import {
  freeSlots,
  resolveTurn,
  ROW_STEPS,
  STEER_TURNS,
  stackKey,
  type SailOrder,
  type SteerOrder,
  type Action,
  type CommandCard,
  type GameEvent,
  type GameState,
  type Player,
  type PlayerId,
  type RulesConfig,
  type Ship,
  type Team,
  type Weather,
  type WeatherCard,
  type WindStrength,
} from '@msb/msb-rules';
import { distanceMap, distanceOf, type DistanceMap } from './distance';
import { chooseProgram, type AiLevel } from './levels';
import { BALANCED, WEIGHTS, type Style, type Weights } from './weights';
import { STYLES, type Personality } from './personality';
import { chooseDiscards } from './discard';

export { WEIGHTS } from './weights';

/** How many partial programs to keep after each Part (beam width). */
export const BEAM = 4;

/** A program: slot key → card id. */
export type Program = Readonly<Record<string, string>>;

/** The weather the ship will sail in next turn: the next card if it's a wind, else the current one. */
export function planningWeather(state: GameState): Weather {
  const { spaces, now } = state.weather;
  const card = (id: string | undefined) => state.setup.weatherCards.find((c: WeatherCard) => c.id === id);
  const next = card(spaces[(now + 1) % 6]);
  const current = card(spaces[now]);
  const usable = (c: WeatherCard | undefined): c is WeatherCard & { strength: WindStrength } => c !== undefined && c.strength !== 'newFront';
  const pick = usable(next) ? next : (current as WeatherCard & { strength: WindStrength });
  return { strength: pick.strength, direction: pick.direction ?? 0 };
}

/**
 * Where the ship is heading for: her home port when carrying treasure, else the loose treasure, or (none loose) a rival carrying
 * it, to knock it loose. A raider goes for rivals first: any rival carrying treasure, or else rival ships and treasure alike.
 */
export function goals(state: GameState, ship: Ship, raider = false): string[] {
  const team = (state.players[ship.player] as Player).team;
  if (ship.carrying) return [hexKey((state.teams[team] as Team).homePort)];
  const rivals = Object.values(state.ships).filter((s) => s.status === 'afloat' && (state.players[s.player] as Player).team !== team);
  const carriers = rivals.filter((s) => s.carrying).map((s) => hexKey(s.pos));
  if (!raider) return state.treasures.length > 0 ? [...state.treasures] : carriers;
  return carriers.length > 0 ? carriers : [...state.treasures, ...rivals.map((s) => hexKey(s.pos))];
}

/** Forget what this player couldn't know: rivals' programs and hands, and the dice (the RNG) to come. */
export function determinize(state: GameState, player: PlayerId): GameState {
  const copy = JSON.parse(JSON.stringify(state)) as GameState;
  const team = (copy.players[player] as Player).team;
  for (const ship of Object.values(copy.ships)) {
    if ((copy.players[ship.player] as Player).team === team) continue;
    ship.program = {};
  }
  // A different but fixed stream: the AI can't foresee the real rolls, and the same position always gets the same plan.
  copy.rng = (Math.imul(copy.rng ^ 0x9e3779b9, 2654435761) | 1) >>> 0;
  return copy;
}

/** The end of a simulated turn: the state, and the ships that sank during it (a sunk ship is back afloat after Upkeep). */
export interface Simulation {
  readonly state: GameState;
  readonly sank: ReadonlySet<string>;
}

/** Run the whole turn on a copy, with every question answered by its default. */
export function simulate(base: GameState, shipId: string, program: Program, config: RulesConfig): Simulation {
  const state = JSON.parse(JSON.stringify(base)) as GameState;
  const ship = state.ships[shipId] as Ship;
  // Played cards leave the hand, as when placed for real (so a look at next turn can't use them again).
  const used = Object.values(program);
  ship.hand = ship.hand.filter((c) => !used.includes(c));
  ship.program = { ...program };
  state.phase = 'resolving';
  const sank = new Set<string>();
  const ctx: ResolutionContext<GameEvent> = {
    ask: <T>(d: PendingDecision<T>) => d.options[d.defaultIndex] as T,
    emit: (e) => {
      if (e.type === 'ShipSank') sank.add(e.ship);
    },
  };
  return { state: resolveTurn(config)(state, ctx), sank };
}

const healthy = (s: Ship) => s.crew.filter((c) => c.state === 'healthy').length;

/** How good the position after a turn is, for this ship. */
export function evaluate(
  before: GameState,
  sim: Simulation,
  shipId: string,
  dist: DistanceMap,
  program: Program,
  weather?: Weather,
  w: Weights = WEIGHTS,
): number {
  const after = sim.state;
  const was = before.ships[shipId] as Ship;
  const me = after.ships[shipId] as Ship;
  const team = (before.players[was.player] as Player).team;
  const scoreOf = (s: GameState) => (s.teams[team] as Team).score;
  let score = Object.keys(program).length * w.cardUsed;
  const scored = scoreOf(after) - scoreOf(before);
  score += scored * w.scored;
  // Sinking costs the same whatever else happens: she's back in port, so score where she is now as well (skipping that made
  // sinking look good when far from every goal, so ships sailed off the map on purpose).
  if (sim.sank.has(shipId)) score += w.sunk;
  if (me.carrying && !was.carrying) score += w.pickUp;
  if (!me.carrying && was.carrying && scored === 0) score += w.loseTreasure;
  score += distanceOf(dist, me.pos) * w.perDistance;
  // Facing a nearer hex is worth a little: next turn starts in the right direction.
  const ahead = neighbor(me.pos, me.heading);
  if (distanceOf(dist, ahead) < distanceOf(dist, me.pos)) score += w.facingGoal;
  score += (me.blocked.length - was.blocked.length) * w.slotDamaged;
  score += (healthy(was) - healthy(me)) * w.crewHurt;
  const terrain = after.setup.map.hexes[hexKey(me.pos)]?.terrain;
  if (terrain === 'roughWater' || terrain === 'storm') score += w.inHazard;
  if (me.stuck) score += w.stranded;
  const onMap = (h: Hex) => after.setup.map.hexes[hexKey(h)] !== undefined;
  // No drift in her own port (§8.2.4), and the port is on the rim, so the edge is no danger there.
  const inPort = hexKey(me.pos) === hexKey((after.teams[team] as Team).homePort);
  if (!inPort && ([0, 1, 2, 3, 4, 5] as Direction[]).some((d) => !onMap(neighbor(me.pos, d)))) score += w.onEdge;
  if (!inPort && weather && weather.strength !== 'deadCalm' && weather.strength !== 'light' && !onMap(neighbor(me.pos, weather.direction))) score += w.driftOffMap;
  for (const [id, other] of Object.entries(after.ships)) {
    const old = before.ships[id] as Ship;
    if ((before.players[old.player] as Player).team === team) continue;
    if (sim.sank.has(id)) score += w.enemySunk;
    else score += (other.blocked.length - old.blocked.length + healthy(old) - healthy(other)) * w.enemyHurt;
  }
  return score;
}

type Row = 'sail' | 'steer' | 'action';
const ROWS: readonly Row[] = ['sail', 'steer', 'action'];

/** The cards in the hand grouped by the order they carry in this row. */
function byOrder(row: Row, hand: readonly string[], cards: ReadonlyMap<string, CommandCard>): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const id of hand) {
    const order = (cards.get(id) as CommandCard)[row];
    groups.set(order, [...(groups.get(order) ?? []), id]);
  }
  return groups;
}

/** One way to fill a row's slot: nothing, or one or two cards (each a list of hand cards that would do). */
type RowOption = readonly (readonly string[])[] | undefined;

/** Where a pair of rowing orders takes her from the origin facing north (row in turn, §3.4). */
function rowed(orders: readonly SailOrder[]): string {
  let at = hex(0, 0);
  for (const o of orders) for (const turn of ROW_STEPS[o] as readonly number[]) at = neighbor(at, (((turn % 6) + 6) % 6) as Direction);
  return hexKey(at);
}

/**
 * The ways to fill a row's slot from this hand (§3.4 stacking, v0.153–v0.160): each distinct order on its own, plus the stacked
 * pairs that do something no single card in the hand does: Half + Half when there's no Full Sail; two rows that end somewhere no
 * single row card reaches; an Anchor after each move; two Steer cards whose turns add up to a turn no single card gives.
 */
export function rowOptions(row: Row, hand: readonly string[], cards: ReadonlyMap<string, CommandCard>, stack: boolean): RowOption[] {
  const groups = byOrder(row, hand, cards);
  const options: RowOption[] = [undefined, ...[...groups.values()].map((ids) => [ids])];
  if (!stack || row === 'action') return options;
  const orders = [...groups.keys()];
  const twice = (o: string) => (groups.get(o)?.length ?? 0) >= 2;
  const pair = (a: string, b: string) => options.push([groups.get(a) as string[], groups.get(b) as string[]]);
  if (row === 'steer') {
    const turn = (os: readonly string[]) => (((os.reduce((t, o) => t + STEER_TURNS[o as SteerOrder], 0) % 6) + 6) % 6);
    const seen = new Set([0, ...orders.map((o) => turn([o]))]);
    orders.forEach((a, i) =>
      orders.slice(i).forEach((b) => {
        const t = turn([a, b]);
        if ((a !== b || twice(a)) && !seen.has(t)) {
          seen.add(t);
          pair(a, b);
        }
      }),
    );
    return options;
  }
  if (twice('half') && !groups.has('full')) pair('half', 'half');
  const rows = orders.filter((o) => ROW_STEPS[o as SailOrder]) as SailOrder[];
  const reached = new Set([rowed([]), ...rows.map((o) => rowed([o]))]);
  for (const a of rows)
    for (const b of rows) {
      const end = rowed([a, b]);
      if ((a !== b || twice(a)) && !reached.has(end)) {
        reached.add(end);
        pair(a, b);
      }
    }
  if (groups.has('anchor')) for (const o of orders) if (o !== 'anchor') pair(o, 'anchor');
  return options;
}

/**
 * Distinct cards for a choice of orders (one per row, or none): a small backtracking search, so a combination is only skipped when
 * the hand really can't supply it with different cards.
 */
export function assignCards(wanted: readonly (readonly string[] | undefined)[]): (string | undefined)[] | undefined {
  const pick = (i: number, used: ReadonlySet<string>): (string | undefined)[] | undefined => {
    if (i === wanted.length) return [];
    const options = wanted[i];
    if (options === undefined) {
      const rest = pick(i + 1, used);
      return rest && [undefined, ...rest];
    }
    for (const card of options) {
      if (used.has(card)) continue;
      const rest = pick(i + 1, new Set([...used, card]));
      if (rest) return [card, ...rest];
    }
    return undefined;
  };
  return pick(0, new Set());
}

/**
 * Choose a program for a ship: Part by Part, try every distinct (sail, steer, action) combination from the cards left,
 * simulate the turn, and keep the best few to build on.
 */
export function planProgram(state: GameState, shipId: string, config: RulesConfig, beam = BEAM): Program {
  return (rankPrograms(state, shipId, config, beam)[0] as Ranked).program;
}

/** A candidate program and its score. */
export interface Ranked {
  readonly program: Program;
  readonly score: number;
}

/** The best programs found (up to `beam` of them), best first. */
export function rankPrograms(state: GameState, shipId: string, config: RulesConfig, beam = BEAM, style: Style = BALANCED): Ranked[] {
  const ship = state.ships[shipId] as Ship;
  const world = determinize(state, ship.player);
  const weather = planningWeather(state);
  const dist = distanceMap(state, goals(state, ship, style.raider), weather, config);
  const cards = new Map(state.setup.commandCards.map((c) => [c.id, c]));
  const free = new Set(freeSlots(ship));
  let beams: { program: Program; score: number }[] = [{ program: {}, score: -Infinity }];
  for (const part of [1, 2, 3]) {
    const next: { program: Program; score: number }[] = [];
    for (const beam of beams) {
      const used = new Set(Object.values(beam.program));
      const hand = ship.hand.filter((c) => !used.has(c));
      // For each row: leave it empty, one of the distinct orders the hand carries for it, or a useful stacked pair.
      const rows = ROWS.map((row) => ({
        slot: `${row}${part}`,
        options: free.has(`${row}${part}`) ? rowOptions(row, hand, cards, config.stackCards) : [undefined],
      }));
      for (const sail of rows[0]!.options)
        for (const steer of rows[1]!.options)
          for (const action of rows[2]!.options) {
            // One wanted card per slot (a stacked pair wants two: the slot, then the one on top).
            const slots = [sail, steer, action].flatMap((o, i) => (o ?? []).map((_, k) => (k ? stackKey(rows[i]!.slot) : rows[i]!.slot)));
            const chosen = assignCards([sail, steer, action].flatMap((o) => o ?? []));
            if (!chosen) continue; // the hand can't supply these orders with different cards
            const program: Record<string, string> = { ...beam.program };
            chosen.forEach((card, i) => {
              program[slots[i] as string] = card as string;
            });
            // Every beam and every combination differ, so each program is new.
            const after = simulate(world, shipId, program, config);
            next.push({ program, score: evaluate(world, after, shipId, dist, program, config.windDrift ? weather : undefined, style.weights) });
          }
    }
    beams = next.sort((a, b) => b.score - a.score).slice(0, beam);
  }
  return beams;
}

/**
 * Every action a player's AI takes in the programming phase, in order: place the planned cards, discard down to the hand limit
 * (keeping the most useful mix of orders: discard.ts), then ready.
 */
/** `beam` trades strength for speed: the simulator uses a narrower one to play many games. */
/** How a computer player plays: search width (when no level is given), difficulty level and personality. */
export interface AiOptions {
  readonly beam?: number | undefined;
  readonly level?: AiLevel | undefined;
  readonly personality?: Personality | undefined;
}

export function programmingTurn(state: GameState, player: PlayerId, config: RulesConfig, options: AiOptions = {}): Action[] {
  const style = STYLES[options.personality ?? 'balanced'];
  const actions: Action[] = [];
  for (const id of (state.players[player] as Player).ships) {
    const ship = state.ships[id] as Ship;
    if (ship.status !== 'afloat' || ship.refitting) continue;
    const program = options.level
      ? chooseProgram(state, id, config, options.level, style)
      : (rankPrograms(state, id, config, options.beam, style)[0] as Ranked).program;
    for (const [slot, card] of Object.entries(program)) actions.push({ type: 'place', ship: id, slot, card });
    const left = ship.hand.filter((c) => !Object.values(program).includes(c));
    const cards = new Map(state.setup.commandCards.map((c) => [c.id, c]));
    for (const card of chooseDiscards(left, config.handLimit, ship, cards, style)) actions.push({ type: 'discard', ship: id, card });
  }
  actions.push({ type: 'ready' });
  return actions;
}
