"""Outline text set in Plus Jakarta Sans (variable, instanced at a weight) into SVG path data.

Usage: outline.py <woff2> <weight> <text> [<text> ...]  -> JSON {text: {d, width, ascender, descender, unitsPerEm}}
"""
import io
import json
import sys

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

src, weight, *texts = sys.argv[1:]
font = TTFont(src)
inst = instancer.instantiateVariableFont(font, {"wght": float(weight)})
inst.flavor = None
buf = io.BytesIO()
inst.save(buf)
data = buf.getvalue()

face = hb.Face(data)
hbfont = hb.Font(face)
ttf = TTFont(io.BytesIO(data))
glyphset = ttf.getGlyphSet()
order = ttf.getGlyphOrder()
upem = ttf["head"].unitsPerEm
os2 = ttf["OS/2"]

out = {}
for text in texts:
    b = hb.Buffer()
    b.add_str(text)
    b.guess_segment_properties()
    hb.shape(hbfont, b, {"kern": True, "liga": True})
    x = 0
    pen = SVGPathPen(glyphset)
    bpen = BoundsPen(glyphset)
    for info, pos in zip(b.glyph_infos, b.glyph_positions):
        name = order[info.codepoint]
        # y-up font units -> y-down SVG units, baseline at y=0
        tp = TransformPen(pen, (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset))
        glyphset[name].draw(tp)
        glyphset[name].draw(TransformPen(bpen, (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset)))
        x += pos.x_advance
    out[text] = {
        "d": pen.getCommands(),
        "bounds": bpen.bounds,
        "width": x,
        "ascender": os2.sTypoAscender,
        "descender": os2.sTypoDescender,
        "capHeight": getattr(os2, "sCapHeight", 0),
        "xHeight": getattr(os2, "sxHeight", 0),
        "unitsPerEm": upem,
    }
json.dump(out, sys.stdout)
