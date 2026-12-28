"""Give boards from before gates (22 Dec 2026) a gate for each of their fixed phases.

The tables are what those boards had. They are only read here, so later changes to the gate library must not touch them.
"""

# phase: gate kind, label, checks. The in-engine phase takes its kind from the mode.
PHASES = {
    "concept": ("concept", "Concept", []),
    "whitebox": ("whitebox", "Whitebox", ["Scale and proportions checked", "Footprint and modular snap bounds checked"]),
    "detail": ("geometry", "Detail mesh", ["Silhouette and proportions checked", "Topology, UVs and pivot checked"]),
    "base_color": ("materials", "Base color", ["Color palette and contrast checked", "Material zones clearly separated"]),
    "textures": ("texturing", "Textures & materials",
                 ["Roughness, normal and metallic response checked", "Seams, tiling and wear checked"]),
    "anim_brief": ("anim_brief", "Brief & reference", []),
    "key_poses": ("key_poses", "Key poses",
                  ["Silhouette readability checked", "Anticipation, impact and recovery poses checked"]),
    "timing": ("timing", "Timing & motion", ["Pacing and weight checked", "Arcs and root travel checked"]),
    "anim_polish": ("refinement", "Polish & contacts",
                    ["Foot contacts and weapon alignment checked", "Transitions and secondary motion checked"]),
    "vfx_concept": ("vfx_concept", "Concept & timing", []),
    "vfx_shape": ("shape", "Shape & motion", ["Emitter bounds and scale checked", "Speed and trajectory checked"]),
    "vfx_color": ("vfx_color", "Color & value",
                  ["Contrast against dark and light backgrounds checked", "Palette matches art direction"]),
    "vfx_shaders": ("vfx_shaders", "Textures & shaders",
                    ["Flipbook timing and seams checked", "Shader readability checked"]),
    "build": ("geometry", "Build", ["Scale and pivots checked", "Collision checked", "Topology and UVs checked"]),
    "surface": ("materials", "Surface and motion", ["Target inputs checked", "Appearance or movement checked"]),
    "material": ("materials", "Material",
                 ["Maps and colour space checked", "Tiling and seams checked", "Scene lighting and memory checked"]),
    "animation": ("blocking", "Animation",
                  ["Target skeleton checked", "Foot contacts and root motion checked", "Timing and transitions checked"]),
    "effect": ("motion", "VFX", ["Timing and readability checked", "Emitter bounds and cost checked"]),
    "encounter": ("evidence", "Encounter", ["Named event recorded", "Gameplay timing checked", "Readability checked"]),
    "game": (None, "In-engine QA", ["Gameplay distance and lighting checked", "Performance and readability checked"]),
    "review": ("evidence", "Review", []),
}
IN_ENGINE = {"asset": "integration", "animation_layered": "anim_integration", "vfx_layered": "vfx_integration"}
RECIPES = {
    "asset": ("asset", ["concept", "whitebox", "detail", "base_color", "textures", "game"]),
    "animation_layered": ("animation_layered", ["anim_brief", "key_poses", "timing", "anim_polish", "game"]),
    "vfx_layered": ("vfx_layered", ["vfx_concept", "vfx_shape", "vfx_color", "vfx_shaders", "game"]),
    "location": ("asset", ["concept", "whitebox", "build", "surface", "game", "review"]),
    "concept": ("asset", ["concept"]),
    "material": ("asset", ["material", "game", "review"]),
    "animation": ("animation_layered", ["animation", "game", "review"]),
    "effect": ("vfx_layered", ["effect", "game", "review"]),
    "encounter": ("asset", ["encounter", "game", "review"]),
}


def add_gates(data):
    """Convert in place and return the boards that changed. A gate keeps the ID of its phase, so nothing in it moves."""
    classic = [board for board in data.get("boards", []) if not board.get("gates")]
    for board in classic:
        mode, phases = RECIPES.get(board.get("recipe"), RECIPES["location"])
        gates = []
        for phase in phases:
            kind, label, checks = PHASES[phase]
            # These boards had no ranges, so a range now stops at every gate until the designer changes that.
            gates.append(dict(id=phase, kind=kind or IN_ENGINE[mode], label=label, checks=list(checks), review=True))
            board.setdefault("frames", {}).setdefault(phase, dict(cards=[], pick=None, evidence={}))
        board.update(mode=mode, gates=gates, finalReview=True)
    return classic
