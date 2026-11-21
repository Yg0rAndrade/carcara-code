"""Gera o ícone (flat) do Carcará a partir de src/assets/logo.svg (já espelhado).

Uso:  python scripts/make-icon.py            (grava direto em build/)
      python scripts/make-icon.py <pasta>    (grava numa pasta de teste)
Saída: icon.svg, icon.png (1024) e icon.ico (16..256). Precisa do Chrome e do Pillow.

Duas variantes, porque um desenho só não serve pros dois extremos:
  - GRANDE (64+ px): margem, cantos bem redondos, ave com respiro.
  - PEQUENA (16..48 px: barra de tarefas, Alt+Tab, canto da janela): o quadrado ocupa
    tudo, a ave fica bem maior e a borda tem ~1 px no tamanho final. Reduzir o desenho
    grande pra 16 px deixava a ave com ~8 px e virava borrão (reclamação de 20/11/2026).
"""
import colorsys
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LOGO = ROOT / 'src' / 'assets' / 'logo.svg'
out = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / 'build'
out.mkdir(parents=True, exist_ok=True)
tmp = out / '.icon-tmp'
tmp.mkdir(exist_ok=True)

s = LOGO.read_text(encoding='utf8')
inner = s[s.index('>', s.index('<svg')) + 1 : s.rindex('</svg>')]
inner = re.sub(r'\sfill="[^"]*"', '', inner)  # a cor vem do <use>
vb = re.search(r'viewBox="([^"]+)"', s).group(1)
_, _, VW, VH = map(float, vb.split())


def hsl(h, s_, l):
    r, g, b = colorsys.hls_to_rgb(h / 360, l / 100, s_ / 100)
    return '#%02X%02X%02X' % (round(r * 255), round(g * 255), round(b * 255))


# amarelo padrão = --primary do tema claro (src/index.css). Ícone FLAT: cores chapadas,
# sem degradê, sombra nem relevo (pedido do Ygor em 19/11/2026).
Y = hsl(37.6923, 92.126, 50.1961)
BG = '#1C1814'  # carvão
EDGE = '#3A332B'  # bordinha em volta
S = 1024


def make_svg(margin, radius, border, bird):
    """bird = altura do símbolo (com o respiro interno do logo.svg) / lado do quadrado."""
    t = S - 2 * margin
    bh = t * bird
    bw = bh * VW / VH
    bx, by = (S - bw) / 2, (S - bh) / 2
    h = border / 2
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 {S} {S}">
<defs><symbol id="bird" viewBox="{vb}" preserveAspectRatio="xMidYMid meet">{inner}</symbol></defs>
<rect x="{margin + h}" y="{margin + h}" width="{t - border}" height="{t - border}" rx="{radius - h}"
  fill="{BG}" stroke="{EDGE}" stroke-width="{border}"/>
<use href="#bird" x="{bx:.2f}" y="{by:.2f}" width="{bw:.2f}" height="{bh:.2f}" fill="{Y}"/>
</svg>'''


CHROME = r'C:\Program Files\Google\Chrome\Application\chrome.exe'


def render(svg, name):
    html = tmp / f'{name}.html'
    html.write_text(
        '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}'
        'svg{display:block}</style>' + svg,
        encoding='utf8',
    )
    png = tmp / f'{name}.png'
    subprocess.run(
        [CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars',
         '--default-background-color=00000000', f'--window-size={S},{S}',
         f'--screenshot={png}', html.as_uri()],
        check=True, capture_output=True, timeout=60,
    )
    return Image.open(png).convert('RGBA')


big_svg = make_svg(margin=40, radius=220, border=14, bird=0.88)
big = render(big_svg, 'big')
# borda de 1 px no tamanho de 32 (1024/32 = 32 px aqui); ave ~80% do quadrado
small = render(make_svg(margin=0, radius=200, border=40, bird=1.18), 'small')

SMALL_SIZES = [16, 20, 24, 32, 40, 48]
BIG_SIZES = [64, 128, 256]
imgs = [small.resize((n, n), Image.LANCZOS) for n in SMALL_SIZES]
imgs += [big.resize((n, n), Image.LANCZOS) for n in BIG_SIZES]
sizes = SMALL_SIZES + BIG_SIZES

(out / 'icon.svg').write_text(big_svg, encoding='utf8')
big.save(out / 'icon.png')
imgs[-1].save(out / 'icon.ico', sizes=[(n, n) for n in sizes], append_images=imgs[:-1])
for f in tmp.iterdir():
    f.unlink()
tmp.rmdir()
print('ok:', out, Y)
