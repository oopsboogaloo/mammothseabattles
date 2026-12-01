"""Builds the printed art for board 1 (packages/client/public/art/maps/board-1.{webp,json}) from the designer's scans:
art-src/boards/board-1.png (the two-lobe board) and art-src/boards/port-card.png (the 4-hex port card). The port card goes on the
east edge as drawn, and mirrored on the west edge (mirrored rather than turned, so its columns fit the hex grid there).
The board's hex grid is the same as the earlier prototype boards (whirlpools.json), scaled to this scan.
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
ox, oy = ref['originX'] * sx, ref['originY'] * sy
SHIFT = 2                                 # two columns for the west port: board columns move right by 2 (parity kept)
dx = 1.5 * S * SHIFT
originX = ox                              # column numbers already include the shift
centre = lambda c, r: (originX + 1.5 * S * c, oy + H * (r + 0.5 * (c & 1)))

# The port card: the 4 hexes' bounding box, its hex size, and the centre of its dock hex (top of its left column).
cb = card.getchannel('A').getbbox()
card = card.crop(cb)
cS = card.width / 3.5                     # 2 columns of flat-topped hexes: 3.5 hex radii wide
k = S / cS
card = card.resize((round(card.width * k), round(card.height * k)), Image.LANCZOS)
cS = S
dock = (cS, card.height - math.sqrt(3) * cS * 1.5)   # left column: dock (top) and beach (bottom)

W = math.ceil(centre(16, 0)[0] + S + 40)
out = Image.new('RGBA', (W, board.height), (0, 0, 0, 0))
out.alpha_composite(board, (round(dx), 0))
ex, ey = centre(15, 12)                   # east port: dock hex (15, 12)
out.alpha_composite(card, (round(ex - dock[0]), round(ey - dock[1])))
mirrored = card.transpose(Image.FLIP_LEFT_RIGHT)
wx, wy = centre(1, 2)                     # west port: dock hex (1, 2), mirrored
out.alpha_composite(mirrored, (round(wx - (mirrored.width - dock[0])), round(wy - dock[1])))

hexes = [[c + SHIFT, r] for c, r in ref['hexes']] + [[1, 2], [1, 3], [0, 2], [0, 3], [15, 12], [15, 13], [16, 12], [16, 13]]
out.save(OUT / 'board-1.webp', quality=86, method=6)
(OUT / 'board-1.json').write_text(json.dumps({'width': W, 'height': board.height, 'size': round(S, 3), 'originX': round(originX, 3),
                                               'originY': round(oy, 3), 'layout': 'flat odd-q', 'hexes': hexes}))
print(W, board.height, round(S, 2), len(hexes))
