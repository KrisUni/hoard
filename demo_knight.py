"""Original, editable Death Knight studies for fresh demo workspaces."""
import math
from pathlib import Path

import parts


def knight(style, painted=False):
    """Build the same named core under two different silhouettes."""
    block = style == "block"
    frost = style == "frost"
    steel, shadow, trim, cape, gem = (
        ("#88a4b8", "#2c4157", "#c5e1e4", "#1a706e", "#8effd7") if frost else
        ("#687288", "#252c43", "#e7b46b", "#9d3041", "#ff8e52"))
    pieces = []

    def add(name, shape, center, size, color=steel, turn=0):
        metal = painted and color in (steel, trim)
        pieces.append(dict(name=name, shape=shape, position=list(center), size=list(size),
                           color=color if painted else "#b1bdc1", rotation=[0, turn, 0],
                           metallic=.45 if metal else 0, roughness=.42 if metal else .85))

    def plate(name, center, bottom, top, height, color):
        # Tapered armour with chamfered corners. Both rings wind counterclockwise.
        vertices, faces = [], [list(reversed(range(8))), list(range(8, 16))]
        for (width, depth), z in ((bottom, -height / 2), (top, height / 2)):
            for x, y in ((-3,-5),(3,-5),(5,-3),(5,3),(3,5),(-3,5),(-5,3),(-5,-3)):
                vertices.append([width*x/10, depth*y/10, z])
        for i in range(8):
            j = (i+1) % 8
            faces.append([i, j, j+8, i+8])
        pieces.append(dict(name=name, shape="mesh", position=list(center), vertices=vertices,
                           faces=faces, color=color if painted else "#b1bdc1"))

    plate("Breastplate", (0,0,1.31), (.34,.26), (.57,.36), .46, steel)
    plate("Helmet", (0,0,1.755), (.25,.26), (.32,.33), .32, shadow)
    plate("Tassets", (0,0,.94), (.56,.39), (.35,.28), .32, shadow)
    plate("Cloak", (0,.21,.88), (.98 if frost else .75,.16), (.47,.12), 1.32, cape)
    add("Belt", "cylinder", (0,0,1.105), (.45,.34,.09), shadow)
    add("Cowl", "cylinder", (0,0,1.56), (.47,.42,.14), cape)
    add("Sword", "box", (.417,-.115,.49), (.078,.038,.82), steel)
    for sign, side in ((-1,"L"), (1,"R")):
        x = sign*.16
        add("Boot "+side, "box", (x,-.054,.085), (.195,.34,.17), shadow)
        plate("Greave "+side, (x,0,.33), (.15,.19), (.205,.235), .39, steel)
        add("Thigh "+side, "cylinder", (x,0,.69), (.205,.23,.44), shadow)
        add("Arm "+side, "cylinder", (sign*.36,0,1.29), (.157,.19,.48), shadow, -sign*13)
        add("Hand "+side, "sphere", (sign*.417,-.063,1.015), (.163,.20,.21), shadow)
        plate("Pauldron "+side, (sign*.34,0,1.47), (.34,.46), (.22,.30), .21, steel)
        if block:
            continue
        add("Knee "+side, "box", (x,-.105,.52), (.147,.089,.147), trim, 45)
        add("Cuff "+side, "cylinder", (sign*.40,-.023,1.155), (.218,.236,.21), steel, -sign*9)
        add("Cuff trim "+side, "cylinder", (sign*.412,-.023,1.074), (.223,.242,.032), trim, -sign*9)
        add("Shoulder trim "+side, "box", (sign*.34,0,1.37), (.344,.401,.036), trim)
        add("Eye "+side, "box", (sign*.069,-.16,1.791), (.105,.032,.022), gem, -sign*12)
        for i in range(3):
            add(f"Visor {side}{i+1}", "box", (sign*(.024+i*.029),-.155,1.693),
                (.014,.039,.127-i*.013), steel)
        for i in range(3):
            add(f"Mantle {side}{i+1}", "cone", (sign*(.32+.064*i),0,1.625),
                (.098,.133,.28-.051*i), trim if i == 0 else steel, sign*(12+12*i))
        if frost:
            add("Horn "+side, "cone", (sign*.209,0,1.97), (.139,.15,.41), trim, sign*29)
            add("Tine "+side, "cone", (sign*.20,0,2.067), (.074,.094,.24), trim, -sign*7)
        add("Tabard "+side, "box", (sign*.084,-.206,.807), (.141,.024,.49), cape, -sign*5)
    if not block:
        add("Guard", "box", (.417,-.115,.9), (.327,.077,.055), trim)
        add("Hilt", "cylinder", (.417,-.115,1.046), (.052,.052,.25), shadow)
        add("Pommel", "sphere", (.417,-.115,1.191), (.084,.084,.093), trim)
        add("Blade point", "cone", (.417,-.115,.063), (.078,.038,.12), steel, 180)
        add("Buckle", "box", (0,-.179,1.105), (.105,.038,.105), trim, 45)
        add("Clasp", "box", (0,-.214,1.505), (.135,.038,.135), trim, 45)
        add("Heart", "box", (0,-.241,1.505), (.083,.022,.083), gem, 45)
        add("Helm ridge", "box", (0,-.171,1.79), (.022,.05,.241), trim)
        add("Circlet", "cylinder", (0,0,1.875), (.39,.401,.068), trim)
        if not frost:
            for i in range(9):
                angle = math.tau*i/9
                add(f"Crown {i+1}", "cone", (.161*math.sin(angle),-.161*math.cos(angle),1.955),
                    (.074,.074,.29 if i%2 == 0 else .19), trim)
    return parts.build_glb({"format": parts.FORMAT, "parts": pieces})


def demo_models(workspace):
    """Store real drafts so inspection, edits and exports use the regular paths."""
    models = {}
    folder = Path(__file__).parent / "examples" / "knight"
    for key, style, painted in (("block", "block", False), ("crown", "crown", False),
                                ("frost", "frost", False), ("ember", "crown", True), ("ice", "frost", True)):
        draft = workspace.upload(key+".glb", knight(style, painted))
        picture = folder / (key+".png")
        draft["preview"] = workspace.upload(picture.name, picture.read_bytes())["url"]
        models[key] = draft
    return models
