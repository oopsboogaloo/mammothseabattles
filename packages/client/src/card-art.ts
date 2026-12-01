/**
 * Command card pictures, drawn in the browser from the designer's parts (public/art/card-parts) and the card list, so a change
 * to data/cards/command-cards.csv shows on the cards at once. Every part is a transparent 1064 × 1500 layer in the same frame as
 * the printed card: the three coloured bands, the faint pattern, one layer per order (icon and name, already in its band), and
 * the octopus. The card number is set in a serif font.
 */
import type { CommandCard } from '@msb/msb-rules';

const W = 1064;
const H = 1500;
/** The pictures are drawn at this fraction of the parts' size: plenty for the screen, and quick to make. */
const SCALE = 0.5;
/** Where the bands are in the frame (the card face), and the corner radius. */
const FACE = { x: 55, y: 49, w: 958, h: 1398, r: 44 };
const SERIF = "'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`card part ${src} did not load`));
    img.src = src;
  });
}

/** The parts needed for these cards, by name. */
async function loadParts(cards: readonly CommandCard[], base: string): Promise<Map<string, HTMLImageElement>> {
  const names = new Set(['bands', 'pattern', 'octopus']);
  for (const c of cards) {
    names.add(c.sail);
    names.add(c.steer);
    names.add(c.action);
  }
  const parts = new Map<string, HTMLImageElement>();
  await Promise.all([...names].map(async (n) => parts.set(n, await load(`${base}${n}.png`))));
  return parts;
}

function drawCard(ctx: CanvasRenderingContext2D, card: CommandCard, parts: Map<string, HTMLImageElement>): void {
  const part = (n: string) => parts.get(n) as HTMLImageElement;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(FACE.x, FACE.y, FACE.w, FACE.h, FACE.r);
  ctx.clip();
  ctx.drawImage(part('bands'), 0, 0);
  ctx.drawImage(part('pattern'), 0, 0);
  ctx.drawImage(part(card.sail), 0, 0);
  ctx.drawImage(part(card.steer), 0, 0);
  ctx.drawImage(part(card.action), 0, 0);
  // Octopus icons (top left), one per icon on the card, and the card number (top right).
  const octopus = part('octopus');
  for (let i = 0; i < card.octopus; i++) ctx.drawImage(octopus, 84 + i * (octopus.width + 12), 78);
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

function picture(card: CommandCard, parts: Map<string, HTMLImageElement>): Promise<string> {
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
 * Draw every card and return card id → picture URL. Cards that look the same share a picture. If a part fails to load, the
 * result is empty and the game uses the printed card pictures instead.
 */
export async function buildCardArt(cards: readonly CommandCard[], base = 'art/card-parts/'): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const todo = cards.filter((c) => !drawn.has(lookOf(c)));
  if (todo.length) {
    let parts: Map<string, HTMLImageElement>;
    try {
      parts = await loadParts(todo, base);
    } catch {
      return out;
    }
    for (let i = 0; i < todo.length; i += BATCH) {
      const batch = todo.slice(i, i + BATCH).filter((c) => !drawn.has(lookOf(c)));
      for (const c of batch) drawn.set(lookOf(c), picture(c, parts));
      await Promise.all(batch.map((c) => drawn.get(lookOf(c))));
    }
  }
  for (const c of cards) out.set(c.id, await (drawn.get(lookOf(c)) as Promise<string>));
  return out;
}
