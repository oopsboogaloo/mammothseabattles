/**
 * Programming (rules §5.1): draw cards, place them in the ship board's slots in secret, mark ready,
 * discard down to the hand limit; after the turn, used cards go to the bottom of the deck.
 */

import { Rng } from '@msb/engine';
import type { SailOrder } from './cards';
import type { RulesConfig } from './config';
import { allSlots, cardsToDraw, slotKey } from './shipboard';
import type { GameState, PlayerId, Ship } from './state';

/** Slot keys in board order: sail1 … sail3, steer1 …, action1 … */
export const SLOT_KEYS: readonly string[] = allSlots().map(slotKey);

export type ProgramAction =
  | { readonly type: 'place'; readonly ship: string; readonly slot: string; readonly card: string }
  | { readonly type: 'remove'; readonly ship: string; readonly slot: string }
  | { readonly type: 'discard'; readonly ship: string; readonly card: string }
  | { readonly type: 'ready' };

/** Two of the same Sail order stacked (§3.4): what they make (v0.153 Half + Half; v0.157 Row + Row). */
export const STACKED_SAIL: Readonly<Partial<Record<SailOrder, SailOrder>>> = { half: 'full', rowAhead: 'rowAhead2', rowBack: 'rowBack2' };

/** Where a second card stacked on a slot is kept (§3.4, v0.153): `steer1+` is the card on top of `steer1`. */
export const stackKey = (slot: string): string => `${slot}+`;

/**
 * §3.4 (v0.153): may this card go on top of the one already in this slot? Only in a Sail or Steer slot, one extra card, and in a
 * Sail slot only a pair that makes a bigger order (Half + Half, Row + Row) or an Anchor with a move. Steer cards stack freely: their turns add up.
 */
export function canStack(state: GameState, ship: Ship, slot: string, card: string, config: RulesConfig): boolean {
  if (!config.stackCards || ship.blocked.includes(slot)) return false;
  const under = ship.program[slot];
  if (under === undefined || ship.program[stackKey(slot)] !== undefined) return false;
  if (slot.startsWith('steer')) return true;
  if (!slot.startsWith('sail')) return false;
  // In a Sail slot: Half on Half (= Full Sail), Row Ahead 1 on Row Ahead 1 (= Row Ahead 2), Row Back 1 on Row Back 1 (= Row Back 2);
  // or an Anchor with any one other Sail-band order, either way up: she moves, then drops anchor (v0.159).
  const sailOf = (id: string) => state.setup.commandCards.find((c) => c.id === id)?.sail;
  const sail = sailOf(under);
  const top = sailOf(card);
  if (sail === undefined || top === undefined) return false;
  if ((sail === 'anchor') !== (top === 'anchor')) return true;
  return sail in STACKED_SAIL && top === sail;
}

/** Ships a player programs: her own, afloat (sunk ships wait for Upkeep, §7.8). */
export function programmableShips(state: GameState, player: PlayerId): Ship[] {
  return (state.players[player] as { ships: string[] }).ships.map((id) => state.ships[id] as Ship).filter((s) => s.status === 'afloat' && !s.refitting); // refitting ships can't do anything (§7.7)
}

/** Slots that can take a card: empty and without a damage marker (§7.3). */
export function freeSlots(ship: Ship): string[] {
  return SLOT_KEYS.filter((k) => ship.program[k] === undefined && !ship.blocked.includes(k));
}

/** §5.1: after programming, a hand above the limit must be discarded down to it before the player is ready. */
export function mustDiscard(ship: Ship, config: RulesConfig): boolean {
  return ship.hand.length > config.handLimit;
}

export function programmingActions(state: GameState, player: PlayerId, config: RulesConfig): ProgramAction[] {
  if (state.phase !== 'programming' || !state.players[player] || state.ready.includes(player)) return [];
  const actions: ProgramAction[] = [];
  let canReady = true;
  for (const ship of programmableShips(state, player)) {
    for (const slot of freeSlots(ship)) {
      for (const card of ship.hand) actions.push({ type: 'place', ship: ship.id, slot, card });
    }
    for (const slot of SLOT_KEYS) {
      for (const card of ship.hand) if (canStack(state, ship, slot, card, config)) actions.push({ type: 'place', ship: ship.id, slot: stackKey(slot), card });
    }
    for (const slot of Object.keys(ship.program)) actions.push({ type: 'remove', ship: ship.id, slot });
    if (mustDiscard(ship, config)) {
      canReady = false;
      for (const card of ship.hand) actions.push({ type: 'discard', ship: ship.id, card });
    }
  }
  if (canReady) actions.push({ type: 'ready' });
  return actions;
}

/** Apply a legal place / remove / discard to a copy of the state. */
export function applyProgramming(state: GameState, action: Exclude<ProgramAction, { type: 'ready' }>): GameState {
  const ship = { ...(state.ships[action.ship] as Ship) };
  if (action.type === 'place') {
    ship.hand = ship.hand.filter((c) => c !== action.card);
    ship.program = { ...ship.program, [action.slot]: action.card };
  } else if (action.type === 'remove') {
    const { [action.slot]: card, ...rest } = ship.program;
    // Taking back the bottom card of a stack: the one on top takes its place.
    const top = rest[stackKey(action.slot)];
    if (top !== undefined) {
      delete rest[stackKey(action.slot)];
      rest[action.slot] = top;
    }
    ship.program = rest;
    ship.hand = [...ship.hand, card as string];
  } else {
    ship.hand = ship.hand.filter((c) => c !== action.card);
    return { ...state, ships: { ...state.ships, [ship.id]: ship }, discards: [...state.discards, action.card] };
  }
  return { ...state, ships: { ...state.ships, [ship.id]: ship } };
}

/** §5.1: each afloat ship draws one card per command-card icon on her healthy crew, from the top of the deck. Mutates. */
export function drawCards(state: GameState, ship: Ship): number {
  const count = Math.min(cardsToDraw(ship.crew), state.deck.length);
  ship.hand.push(...state.deck.splice(0, count));
  return count;
}

/**
 * §5.1 step 4: used cards (programs, plus cards discarded down to the hand limit) are shuffled and put on the bottom of the deck.
 * Mutates.
 */
export function returnUsedCards(state: GameState): void {
  const used = [...state.discards];
  for (const ship of Object.values(state.ships)) {
    used.push(...Object.values(ship.program)); // stacked cards too (§3.4)
    ship.program = {};
  }
  const rng = new Rng(state.rng);
  state.deck.push(...rng.shuffle(used));
  state.rng = rng.state;
  state.discards = [];
}
