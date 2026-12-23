"""Makes the fonts of the phone app from those of the web app.

Android needs one TTF file for every weight and cannot join the two halves (Latin and Latin extended) that
web pages load separately. Run it again after changing a font: python3 build/fonts.py (needs fonttools and brotli).
"""

from pathlib import Path

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

here = Path(__file__).resolve().parent.parent
modules = here.parent / "web" / "node_modules"
out = here / "android/app/src/main/assets/fonts"

# Name in the app, package, weight. The night market uses its strong font for headlines too.
fonts = [
    ("Altitude Light", "@fontsource-variable/figtree", 330),
    ("Altitude", "@fontsource-variable/figtree", 400),
    ("Altitude Strong", "@fontsource-variable/figtree", 600),
    ("Altitude Head", "@fontsource-variable/figtree", 450),
    ("Night market", "@fontsource/chakra-petch", 400),
    ("Night market Strong", "@fontsource/chakra-petch", 600),
    ("Airship", "@fontsource/barlow", 400),
    ("Airship Strong", "@fontsource/barlow", 600),
    ("Airship Head", "@fontsource/barlow-condensed", 600),
    ("Station", "@fontsource-variable/jura", 500),
    ("Station Strong", "@fontsource-variable/jura", 700),
    ("Station Head", "@fontsource-variable/jura", 420),
    ("Station Brand", "@fontsource/michroma", 400),
    ("Archive", "@fontsource-variable/hanken-grotesk", 400),
    ("Archive Strong", "@fontsource-variable/hanken-grotesk", 620),
    ("Archive Head", "@fontsource/encode-sans-expanded", 500),
]


def part(package: str, subset: str, weight: int) -> TTFont | None:
    name = package.split("/")[1]
    variable = "variable" in package
    file = modules / package / "files" / (
        f"{name}-{subset}-wght-normal.woff2" if variable else f"{name}-{subset}-{weight}-normal.woff2"
    )
    if not file.exists():
        return None
    font = TTFont(file)
    if variable:
        instantiateVariableFont(font, {"wght": weight}, inplace=True)
    font.flavor = None
    return font


for name, package, weight in fonts:
    files = []
    for subset in ("latin", "latin-ext"):
        font = part(package, subset, weight)
        if font is None:
            continue
        # The rules for kerning cannot always be joined, so those of the first half stay.
        if subset == "latin-ext":
            for table in ("GSUB", "GPOS", "GDEF"):
                if table in font:
                    del font[table]
        file = out / f"part-{subset}.ttf"
        font.save(file)
        files.append(file)
    target = out / f"{name.lower().replace(' ', '-')}.ttf"
    if len(files) > 1:
        Merger().merge([str(file) for file in files]).save(target)
    else:
        files[0].replace(target)
        files = []
    for file in files:
        file.unlink()
    font = TTFont(target)
    print(f"{target.name}: {target.stat().st_size // 1024} KB, {len(font.getGlyphOrder())} glyphs")

# The neon sign of the night market only has the letters of its name.
sign = TTFont(here.parent / "web/src/themes/night-market/sign.woff2")
sign.flavor = None
sign.save(out / "night-market-sign.ttf")
