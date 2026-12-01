import { describe, expect, it } from 'vitest';
import type { PendingDecision, ResolutionContext } from '@msb/engine';
import { Direction, distance, hex, hexKey, neighbor } from '@msb/hex';
import {
  DEFAULT_CONFIG,
  HIDDEN,
  viewShip,
  canStack,
  cardsInSlot,
  createGame,
  makeConfig,
  moveShip,
  newGame,
  returnUsedCards,
  revealPart,
  sailOrder,
  steerShip,
  takeDamage,
  type CommandCard,
  type GameEvent,
  type GameState,
  type MapHex,
  type RulesConfig,
} from '@msb/msb-rules';
import { CALM_WEATHER, TEST_CARDS } from './fixtures';

const { N } = Direction;
const O = hex(0, 0);
const game = createGame(DEFAULT_CONFIG);

function start(): GameState {
  const hexes: Record<string, MapHex> = {};
  for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) if (distance(O, hex(q, r)) <= 4) hexes[hexKey(hex(q, r))] = { terrain: 'sea' };
  const seats = [
    { player: 'A', team: 'red', name: 'A', homePort: hex(-4, 0), heading: N },
    { player: 'B', team: 'blue', name: 'B', homePort: hex(4, -4), heading: N },
  ];
  const s = newGame({ seed: 1, map: { id: 't', hexes }, seats, commandCards: TEST_CARDS, weatherCards: CALM_WEATHER });
  Object.assign(s.ships['A-ship']!, { pos: O, heading: N });
  Object.assign(s.ships['B-ship']!, { pos: hex(3, -3), heading: N });
  return s;
}

/** Cards with these orders (the n-th such card), put into A's hand. */
const find = (want: Partial<CommandCard>, n = 0) =>
  TEST_CARDS.filter((c) => Object.entries(want).every(([k, v]) => c[k as keyof CommandCard] === v))[n]!.id;
function give(s: GameState, ...ids: string[]) {
  for (const id of ids) {
    for (const ship of Object.values(s.ships)) ship.hand = ship.hand.filter((c) => c !== id);
    s.deck = s.deck.filter((c) => c !== id);
  }
  s.ships['A-ship']!.hand.push(...ids);
}
const ctx = (events: GameEvent[]): ResolutionContext<GameEvent> => ({
  ask: <O,>(d: PendingDecision<O>) => d.options[d.defaultIndex] as O,
  emit: (e) => events.push(e),
});
const run = (s: GameState, fn: (m: { state: GameState; config: RulesConfig; part: 1; ctx: ResolutionContext<GameEvent> }) => void) => {
  const events: GameEvent[] = [];
  fn({ state: s, config: DEFAULT_CONFIG, part: 1, ctx: ctx(events) });
  return events;
};

const half1 = find({ sail: 'half' }, 0);
const half2 = find({ sail: 'half' }, 1);
const full = find({ sail: 'full' });
const easePort = (n: number) => find({ steer: 'easePort' }, n);
const easeStbd = find({ steer: 'easeStbd' });

describe('stacking two cards in a slot (rules §3.4, v0.153)', () => {
  it('a second Steer card, or Half Sail on Half Sail, can go on top; nothing else, and never a third', () => {
    const s = start();
    give(s, half1, half2, full, easePort(0), easePort(1), easeStbd);
    const a = s.ships['A-ship']!;
    expect(canStack(s, a, 'sail1', half2, DEFAULT_CONFIG)).toBe(false); // nothing to stack on yet
    let t = game.apply(s, 'A', { type: 'place', ship: 'A-ship', slot: 'sail1', card: half1 }).state;
    t = game.apply(t, 'A', { type: 'place', ship: 'A-ship', slot: 'steer1', card: easePort(0) }).state;
    t = game.apply(t, 'A', { type: 'place', ship: 'A-ship', slot: 'action1', card: easeStbd }).state;
    const legal = game.legalActions(t, 'A');
    expect(legal).toContainEqual({ type: 'place', ship: 'A-ship', slot: 'sail1+', card: half2 });
    expect(legal).not.toContainEqual({ type: 'place', ship: 'A-ship', slot: 'sail1+', card: full });
    expect(legal).toContainEqual({ type: 'place', ship: 'A-ship', slot: 'steer1+', card: full }); // any card's Steer order
    expect(legal.some((x) => x.type === 'place' && x.slot === 'action1+')).toBe(false);
    t = game.apply(t, 'A', { type: 'place', ship: 'A-ship', slot: 'steer1+', card: easePort(1) }).state;
    expect(canStack(t, t.ships['A-ship']!, 'steer1', full, DEFAULT_CONFIG)).toBe(false); // already two
    expect(game.legalActions(t, 'A')).toContainEqual({ type: 'remove', ship: 'A-ship', slot: 'steer1+' });
    // A damaged slot, or with the rule off: no stacking.
    const off = makeConfig({ stackCards: false });
    expect(canStack(t, t.ships['A-ship']!, 'sail1', half2, off)).toBe(false);
    t.ships['A-ship']!.blocked = ['sail1'];
    expect(canStack(t, t.ships['A-ship']!, 'sail1', half2, DEFAULT_CONFIG)).toBe(false);
    expect(cardsInSlot(t, t.ships['A-ship']!, 'sail1')).toEqual([]);
  });

  it('taking back the bottom card moves the top one down; used stacked cards are returned too', () => {
    const s = start();
    give(s, easePort(0), easePort(1));
    let t = game.apply(s, 'A', { type: 'place', ship: 'A-ship', slot: 'steer2', card: easePort(0) }).state;
    t = game.apply(t, 'A', { type: 'place', ship: 'A-ship', slot: 'steer2+', card: easePort(1) }).state;
    const down = game.apply(t, 'A', { type: 'remove', ship: 'A-ship', slot: 'steer2' }).state;
    expect(down.ships['A-ship']!.program).toEqual({ steer2: easePort(1) });
    expect(down.ships['A-ship']!.hand).toContain(easePort(0));
    const up = game.apply(t, 'A', { type: 'remove', ship: 'A-ship', slot: 'steer2+' }).state;
    expect(up.ships['A-ship']!.program).toEqual({ steer2: easePort(0) });
    const used = structuredClone(t);
    returnUsedCards(used);
    expect(used.ships['A-ship']!.program).toEqual({});
    expect(used.deck.slice(-2).sort()).toEqual([easePort(0), easePort(1)].sort()); // shuffled back into the deck
  });

  it('two Half Sails sail as Full Sail, at the lower of their numbers; stacked turns add up', () => {
    const s = start();
    give(s, half1, half2, easePort(0), easePort(1), easeStbd);
    const a = s.ships['A-ship']!;
    a.program = { sail1: half2, 'sail1+': half1, steer1: easePort(0), 'steer1+': easePort(1) };
    expect(revealPart(s, 1)['A-ship']).toEqual({ sail: half2, 'sail+': half1, steer: easePort(0), 'steer+': easePort(1) });
    // Initiative: the lower card. A has 440 under 400, B has 420: by A's bottom card alone A would go first, but she moves at
    // 400, so B goes first (higher moves first, §5.3).
    const order = start();
    order.ships['A-ship']!.program = { sail1: find({ sail: 'half' }, 2), 'sail1+': find({ sail: 'half' }, 0) };
    order.ships['B-ship']!.program = { sail1: find({ sail: 'half' }, 1) };
    expect(sailOrder(order, 1, DEFAULT_CONFIG).map((x) => x.id)).toEqual(['B-ship', 'A-ship']);
    // She goes as far as one Full Sail card takes her, which is further than one Half Sail in this wind.
    const sailed = (program: Record<string, string>) => {
      const t = structuredClone(s);
      t.ships['A-ship']!.program = program;
      run(t, (m) => moveShip(m, t.ships['A-ship']!));
      return distance(O, t.ships['A-ship']!.pos);
    };
    const fullGoes = sailed({ sail1: full });
    expect(fullGoes).toBeGreaterThan(sailed({ sail1: half1 }));
    const events = run(s, (m) => moveShip(m, a));
    expect(events[0]).toMatchObject({ type: 'SailSet', sail: 'full', order: 'full' });
    expect(distance(O, a.pos)).toBe(fullGoes);
    expect(events.filter((e) => e.type === 'ShipMoved')).toHaveLength(distance(O, a.pos));
    run(s, (m) => steerShip(m, a));
    expect(a.heading).toBe(Direction.SW); // two Ease Ports: 120° to port
    // Ease Port + Ease Starboard cancel out: she still "steers", facing the same way.
    a.program = { steer1: easePort(0), 'steer1+': easeStbd };
    const turned = run(s, (m) => steerShip(m, a));
    expect(turned).toEqual([{ type: 'ShipTurned', rule: '5.2', ship: 'A-ship', from: Direction.SW, to: Direction.SW, cause: 'steer' }]);
  });

  it('rivals see a stacked card when its Part is revealed, and not before', () => {
    const s = start();
    give(s, easePort(0), easePort(1));
    s.ships['A-ship']!.program = { steer1: easePort(0), 'steer1+': easePort(1), 'steer2+': easePort(1) };
    Object.assign(s, { phase: 'resolving', part: 1 });
    expect(viewShip(s, 'B', s.ships['A-ship']!).program).toEqual({ steer1: easePort(0), 'steer1+': easePort(1), 'steer2+': HIDDEN });
  });

  it('any two rowing orders stack and are rowed in turn, bottom card first (v0.160)', () => {
    const s = start();
    const ra = (n: number) => find({ sail: 'rowAhead' }, n);
    const rb = (n: number) => find({ sail: 'rowBack' }, n);
    // The test deck has no diagonal rows: make a third Row Back 1 into Row Ahead to Port for this game.
    const port = rb(2);
    s.setup = { ...s.setup, commandCards: s.setup.commandCards.map((c) => (c.id === port ? { ...c, sail: 'rowAheadPort' as const } : c)) };
    give(s, ra(0), ra(1), rb(0), rb(1), port, half1);
    const a = s.ships['A-ship']!;
    a.program = { sail1: ra(0) };
    for (const card of [ra(1), rb(0), port]) expect(canStack(s, a, 'sail1', card, DEFAULT_CONFIG)).toBe(true);
    expect(canStack(s, a, 'sail1', half1, DEFAULT_CONFIG)).toBe(false); // a row and a sail: no
    // Two Row Back 1: two hexes astern, heading kept, one SailSet per card.
    a.program = { sail1: rb(0), 'sail1+': rb(1) };
    let events = run(s, (m) => moveShip(m, a));
    expect(events.filter((e) => e.type === 'SailSet').map((e) => (e as { order: string }).order)).toEqual(['rowBack', 'rowBack']);
    expect(a.pos).toEqual(neighbor(neighbor(O, 3), 3));
    expect(a.heading).toBe(N);
    // Row Ahead 1, then Row Ahead to Port: north, then north-west.
    Object.assign(a, { pos: O, heading: N, program: { sail1: ra(0), 'sail1+': port } });
    run(s, (m) => moveShip(m, a));
    expect(a.pos).toEqual(neighbor(neighbor(O, N), 5));
    // Sunk on the first card (off the map edge): the second isn't rowed.
    Object.assign(a, { pos: hex(0, -4), heading: N, program: { sail1: ra(0), 'sail1+': rb(0) } });
    events = run(s, (m) => moveShip(m, a));
    expect(a.status).not.toBe('afloat');
    expect(events.filter((e) => e.type === 'SailSet')).toHaveLength(1);
  });

  it('an Anchor stacks with any one move, either way up: she moves, then drops anchor (v0.159)', () => {
    const s = start();
    const ra = find({ sail: 'rowAhead' });
    const an = (n: number) => find({ sail: 'anchor' }, n);
    give(s, ra, half1, an(0), an(1));
    const a = s.ships['A-ship']!;
    a.program = { sail1: an(0) };
    expect(canStack(s, a, 'sail1', ra, DEFAULT_CONFIG)).toBe(true);
    expect(canStack(s, a, 'sail1', an(1), DEFAULT_CONFIG)).toBe(false); // two Anchors: no
    expect(canStack(s, a, 'sail1', 'no-such-card', DEFAULT_CONFIG)).toBe(false); // only real Sail-band orders
    a.program = { sail1: half1 };
    expect(canStack(s, a, 'sail1', an(0), DEFAULT_CONFIG)).toBe(true);
    // Row Ahead 1 + Anchor: one hex north, then anchored at No Sail for the rest of the Part.
    a.program = { sail1: ra, 'sail1+': an(0) };
    const events = run(s, (m) => moveShip(m, a));
    expect(events.filter((e) => e.type === 'SailSet')).toEqual([
      { type: 'SailSet', rule: '6.1', ship: 'A-ship', sail: 'none', order: 'rowAhead' },
      { type: 'SailSet', rule: '6.1', ship: 'A-ship', sail: 'none', order: 'anchor', after: true },
    ]);
    expect(a.pos).toEqual(neighbor(O, N));
    expect(a.anchored).toBe(true);
    // Now nobody can push her: B rows into her and stops.
    const b = s.ships['B-ship']!;
    Object.assign(b, { pos: neighbor(neighbor(O, N), 3 as Direction), heading: N, program: { sail1: ra } });
    const rammed = run(s, (m) => moveShip(m, b));
    expect(rammed).toContainEqual(expect.objectContaining({ type: 'ShipRammed', ship: 'A-ship', by: 'B-ship' }));
    expect(rammed).toContainEqual(expect.objectContaining({ type: 'ShipStopped', ship: 'B-ship', by: 'anchored' }));
    expect(a.pos).toEqual(neighbor(O, N));
    expect(b.pos).toEqual(neighbor(neighbor(O, N), 3 as Direction));
    // In a whole turn, an Anchor under the move doesn't hold her before she moves: B, moving first (higher number), pushes her
    // north; then she rows on north and anchors.
    const turn = start();
    const byInit = (id: string) => TEST_CARDS.find((c) => c.id === id)!.initiative;
    const rows = TEST_CARDS.filter((c) => c.sail === 'rowAhead').sort((x, y) => y.initiative - x.initiative);
    const [first, mine] = [rows[0]!.id, rows[rows.length - 1]!.id];
    const anchor = TEST_CARDS.filter((c) => c.sail === 'anchor').sort((x, y) => x.initiative - y.initiative)[0]!.id;
    expect(byInit(first)).toBeGreaterThan(Math.min(byInit(mine), byInit(anchor)));
    give(turn, anchor, mine);
    turn.ships['B-ship']!.hand = [first];
    Object.assign(turn.ships['B-ship']!, { pos: neighbor(O, 3 as Direction), heading: N });
    let t = game.apply(turn, 'A', { type: 'place', ship: 'A-ship', slot: 'sail1', card: anchor }).state;
    t = game.apply(t, 'A', { type: 'place', ship: 'A-ship', slot: 'sail1+', card: mine }).state;
    t = game.apply(t, 'A', { type: 'ready' }).state;
    t = game.apply(t, 'B', { type: 'place', ship: 'B-ship', slot: 'sail1', card: first }).state;
    const pushed = game.apply(t, 'B', { type: 'ready' });
    expect(pushed.events).toContainEqual(expect.objectContaining({ type: 'ShipMoved', ship: 'A-ship', from: O, to: neighbor(O, N), cause: 'push' }));
    // The ram's damage goes in steer1 (option 3), so her stacked Sail cards survive.
    const played = game.apply(pushed.state, 'A', { type: 'answer', choice: 3 }).events;
    expect(played).toContainEqual(expect.objectContaining({ type: 'ShipMoved', ship: 'A-ship', from: neighbor(O, N), cause: 'row' }));
    expect(played).toContainEqual(expect.objectContaining({ type: 'SailSet', ship: 'A-ship', order: 'anchor', after: true }));
    // Sunk on the way (rowing off the map edge): no anchor.
    const edge = start();
    Object.assign(edge.ships['A-ship']!, { pos: hex(0, -4), program: { sail1: an(0), 'sail1+': ra } });
    const sank = run(edge, (m) => moveShip(m, edge.ships['A-ship']!));
    expect(edge.ships['A-ship']!.status).not.toBe('afloat');
    expect(sank.some((e) => e.type === 'SailSet' && e.order === 'anchor')).toBe(false);
  });

  it('Ship damage in a stacked slot loses both cards (rules §7.3)', () => {
    const s = start();
    give(s, easePort(0), easePort(1));
    const a = s.ships['A-ship']!;
    a.program = { steer1: easePort(0), 'steer1+': easePort(1) };
    const always = makeConfig({ damageDie: Array(12).fill({ ship: 1, crew: 0 }) });
    const events: GameEvent[] = [];
    const pickSteer1: ResolutionContext<GameEvent> = {
      ask: <O,>(d: PendingDecision<O>) => (d.options.find((o) => (o as { row?: string; part?: number }).row === 'steer' && (o as { part: number }).part === 1) ?? d.options[d.defaultIndex]) as O,
      emit: (e) => events.push(e),
    };
    takeDamage(s, 'A-ship', 1, 'ram', 1, always, pickSteer1);
    expect(events.filter((e) => e.type === 'CardLost').map((e) => (e as { card: string }).card)).toEqual([easePort(0), easePort(1)]);
    expect(a.program).toEqual({});
    expect(s.discards).toEqual(expect.arrayContaining([easePort(0), easePort(1)]));
  });
});
