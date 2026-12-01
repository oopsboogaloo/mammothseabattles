"""Builds the printed art for board 1 from the designer's scans (art-src/boards):
- packages/client/public/art/maps/board-1.webp + .json: the two-lobe board and its hex grid (the same grid as the earlier prototype
  boards, whirlpools.json, scaled to this scan; columns numbered from 2, as in packages/msb-data/src/board-1.ts);
- packages/client/public/art/maps/port-card.webp + .json: the 4-hex port card at the board's hex size, and its dock hex's centre.
The game lays the port cards round the board when a game starts (packages/client/src/board-art.ts), wherever the setup put them.
Run: python3 tools/build-board-1.py"""
import json, math
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'packages/client/public/art/maps'
ref = json.loads((OUT / 'whirlpools.json').read_text())
board = Image.open(ROOT / 'art-src/boards/board-1.png').convert('RGBA')
card = Image.open(ROOT / 'art-src/boards/port-card.png').convert('RGBA')

sx, sy = board.width / ref['width'], board.height / ref['height']
S = ref['size'] * sx                      # hex radius in the scan
H = math.sqrt(3) * S
SHIFT = 2                                 # columns numbered from 2 (see board-1.ts)
originX = ref['originX'] * sx - 1.5 * S * SHIFT
originY = ref['originY'] * sy
board.save(OUT / 'board-1.webp', quality=86, method=6)
(OUT / 'board-1.json').write_text(json.dumps({'width': board.width, 'height': board.height, 'size': round(S, 3),
    'originX': round(originX, 3), 'originY': round(originY, 3), 'layout': 'flat odd-q',
    'hexes': [[c + SHIFT, r] for c, r in ref['hexes']]}))

# The port card: dock (top of the left column) and castle beach below it; the town's two hexes to the right.
card = card.crop(card.getchannel('A').getbbox())
k = S / (card.width / 3.5)                # 2 columns of flat-topped hexes: 3.5 hex radii wide
card = card.resize((round(card.width * k), round(card.height * k)), Image.LANCZOS)
dock = (S, card.height - H * 1.5)
card.save(OUT / 'port-card.webp', quality=88, method=6)
(OUT / 'port-card.json').write_text(json.dumps({'size': round(S, 3), 'dockX': round(dock[0], 2), 'dockY': round(dock[1], 2)}))
print(board.size, round(S, 2), card.size, dock)
