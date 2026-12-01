/**
 * Command card pictures, drawn in the browser from the designer's parts (public/art/card-parts) and the card list, so a change
 * to data/cards/command-cards.csv shows on the cards at once. Every part is a transparent 1064 × 1500 layer in the same frame as
 * the printed card: the three coloured bands, the faint pattern, one layer per order (icon and name, already in its band), and
 * the octopus. The card number is set in a serif font.
 */
import type { CommandCard } from '@msb/msb-rules';
import { ACTION_LABEL, SAIL_LABEL, STEER_LABEL } from './data/content';

const W = 1064;
const H = 1500;
/** The pictures are drawn at this fraction of the parts' size: plenty for the screen, and quick to make. */
const SCALE = 0.5;
/** Where the bands are in the frame (the card face), and the corner radius. */
const FACE = { x: 55, y: 49, w: 958, h: 1398, r: 44 };
const SERIF = "'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";

/** A part ready to draw: shrunk to the size the cards are drawn at (to save memory), with its size in the frame. */
interface Part {
  readonly bitmap: ImageBitmap;
  readonly w: number;
  readonly h: number;
}
/** A part that hasn't loaded after this long is treated as missing, so a stalled download can't hold up the game. */
const LOAD_TIMEOUT_MS = 10_000;

function load(src: string): Promise<Part> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error(`card part ${src} timed out`)), LOAD_TIMEOUT_MS);
    img.onload = () => {
      clearTimeout(timer);
      const w = img.naturalWidth, h = img.naturalHeight;
      createImageBitmap(img, { resizeWidth: Math.max(1, Math.round(w * SCALE)), resizeHeight: Math.max(1, Math.round(h * SCALE)), resizeQuality: 'high' }).then(
        (bitmap) => resolve({ bitmap, w, h }),
        reject,
      );
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`card part ${src} did not load`));
    };
    img.src = src;
  });
}

/** If a part doesn't load, the card is still drawn from its orders: plain band colours, and each order's name in type. */
const BAND_FALLBACK = [
  { colour: '#a9c3da', top: 49, bottom: 512, baseline: 498 },
  { colour: '#fffba5', top: 512, bottom: 983, baseline: 965 },
  { colour: '#e17a62', top: 983, bottom: 1447, baseline: 1425 },
] as const;

/** The parts needed for these cards, by name; a part that doesn't load is left out (see BAND_FALLBACK). */
async function loadParts(cards: readonly CommandCard[], base: string): Promise<Map<string, Part>> {
  const names = new Set(['bands', 'pattern', 'octopus']);
  for (const c of cards) {
    names.add(c.sail);
    names.add(c.steer);
    names.add(c.action);
  }
  const parts = new Map<string, Part>();
  await Promise.all([...names].map((n) => load(`${base}${n}.png`).then((img) => parts.set(n, img), () => undefined)));
  return parts;
}

function drawCard(ctx: CanvasRenderingContext2D, card: CommandCard, parts: Map<string, Part>): void {
  const part = (n: string) => parts.get(n);
  const draw = (p: Part, x: number, y: number) => ctx.drawImage(p.bitmap, x, y, p.w, p.h);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(FACE.x, FACE.y, FACE.w, FACE.h, FACE.r);
  ctx.clip();
  const bands = part('bands');
  if (bands) draw(bands, 0, 0);
  else
    for (const b of BAND_FALLBACK) {
      ctx.fillStyle = b.colour;
      ctx.fillRect(FACE.x, b.top, FACE.w, b.bottom - b.top);
    }
  const pattern = part('pattern');
  if (pattern) draw(pattern, 0, 0);
  const names = [SAIL_LABEL[card.sail], STEER_LABEL[card.steer], ACTION_LABEL[card.action]];
  [card.sail, card.steer, card.action].forEach((order, row) => {
    const img = part(order);
    if (img) return draw(img, 0, 0);
    ctx.fillStyle = '#111';
    ctx.textAlign = 'center';
    ctx.font = `bold 84px ${SERIF}`;
    ctx.fillText(names[row]!.toUpperCase(), W / 2, BAND_FALLBACK[row]!.baseline, FACE.w - 60);
  });
  // Octopus icons (top left), one per icon on the card (a dark disc if the picture didn't load), and the card number (top right).
  const octopus = part('octopus');
  for (let i = 0; i < card.octopus; i++) {
    if (octopus) draw(octopus, 84 + i * (octopus.w + 12), 78);
    else {
      ctx.fillStyle = '#111';
      ctx.beginPath();
      ctx.arc(122 + i * 90, 120, 36, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#111';
  ctx.textAlign = 'right';
  ctx.font = `bold 100px ${SERIF}`;
  ctx.fillText(String(card.initiative), 975, 165);
  ctx.restore();
}

/** Pictures already drawn this session, by how the card looks: a new game with the same cards reuses them. */
const drawn = new Map<string, Promise<string>>();
/** How many cards are drawn and encoded at once (the browser encodes them in parallel). */
const BATCH = 8;

const lookOf = (c: CommandCard) => `${c.sail}|${c.steer}|${c.action}|${c.initiative}|${c.octopus}`;

function picture(card: CommandCard, parts: Map<string, Part>): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * SCALE);
  canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  drawCard(ctx, card, parts);
  // JPEG: the card is opaque (black outside the face), and it encodes faster than WebP or PNG.
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/jpeg', 0.88)), 'image/jpeg', 0.88),
  );
}

/**
 * Draw every card and return card id → picture URL. Cards that look the same share a picture. A part that fails to load is
 * replaced by type (BAND_FALLBACK), so the picture always shows the card's current orders.
 */
export async function buildCardArt(cards: readonly CommandCard[], base = 'art/card-parts/'): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const todo = cards.filter((c) => !drawn.has(lookOf(c)));
  if (todo.length) {
    const parts = await loadParts(todo, base);
    for (let i = 0; i < todo.length; i += BATCH) {
      const batch = todo.slice(i, i + BATCH).filter((c) => !drawn.has(lookOf(c)));
      for (const c of batch) drawn.set(lookOf(c), picture(c, parts));
      await Promise.all(batch.map((c) => drawn.get(lookOf(c))));
    }
    // The parts are only needed while drawing: free their memory now.
    for (const p of parts.values()) p.bitmap.close();
  }
  for (const c of cards) out.set(c.id, await (drawn.get(lookOf(c)) as Promise<string>));
  return out;
}
