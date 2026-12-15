"""Original 3D art for the onleash web app. Run: blender -b --factory-startup --python leash_art.py -- <out_dir> [only]"""
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else "."
ONLY = set(argv[1:])
os.makedirs(OUT, exist_ok=True)


def hex_rgb(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (*lin, 1.0)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.resolution_x = 3000
    scene.render.resolution_y = 2250
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    world = bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.92, 0.94, 1.0, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.45
    return scene


def foam(name, color, rough=0.68, grain=0.75, sheen=0.35):
    """Matte inflatable foam with a visible grain, like a flocked balloon."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    if "Sheen Weight" in bsdf.inputs:
        bsdf.inputs["Sheen Weight"].default_value = sheen
        bsdf.inputs["Sheen Roughness"].default_value = 0.4
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 340
    noise.inputs["Detail"].default_value = 4
    noise.inputs["Roughness"].default_value = 0.7
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = grain
    bump.inputs["Distance"].default_value = 0.03
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    # The grain also mottles the colour slightly, so it reads in flat light too.
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.22
    mix.inputs["A"].default_value = hex_rgb(color)
    nt.links.new(noise.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    return m


def gloss(name, color, rough=0.18):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = hex_rgb(color)
    bsdf.inputs["Roughness"].default_value = rough
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.6
    return m


def assign(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for p in getattr(obj.data, "polygons", []):
        p.use_smooth = True


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def tube(name, pts, radius, mat, cyclic=False):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.resolution_u = 48
    cu.bevel_depth = radius
    cu.bevel_resolution = 10
    cu.use_fill_caps = True
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(pts) - 1)
    for bp, p in zip(sp.bezier_points, pts):
        bp.co = Vector(p)
        bp.handle_left_type = bp.handle_right_type = "AUTO"
    sp.use_cyclic_u = cyclic
    ob = link(bpy.data.objects.new(name, cu))
    ob.data.materials.append(mat)
    return ob


def rounded_box(name, size, loc, mat, bevel=0.3, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (size[0] / 2, size[1] / 2, size[2] / 2)
    bpy.ops.object.transform_apply(scale=True)
    mod = ob.modifiers.new("bevel", "BEVEL")
    mod.width = bevel
    mod.segments = 8
    mod.limit_method = "NONE"
    sub = ob.modifiers.new("sub", "SUBSURF")
    sub.levels = 2
    sub.render_levels = 3
    assign(ob, mat)
    return ob


def ball(name, r, loc, mat, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=64, ring_count=32)
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = scale
    assign(ob, mat)
    return ob


def ring(name, major, minor, loc, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=major, minor_radius=minor, location=loc, rotation=rot,
                                     major_segments=96, minor_segments=32)
    ob = bpy.context.active_object
    ob.name = name
    assign(ob, mat)
    return ob


def bounds():
    """World-space bounds of everything renderable, curves included (evaluated)."""
    dg = bpy.context.evaluated_depsgraph_get()
    lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
    for ob in bpy.context.scene.objects:
        if ob.type not in {"MESH", "CURVE"}:
            continue
        ev = ob.evaluated_get(dg)
        for c in ev.bound_box:
            w = ev.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


def lights_and_camera(elev=12, azim=-18, lens=50, fill=0.82, ortho=None):
    lo, hi = bounds()
    t = (lo + hi) / 2
    radius = (hi - lo).length / 2
    # Fit the bounding sphere to the frame's shorter side, leaving a margin.
    aspect = bpy.context.scene.render.resolution_y / bpy.context.scene.render.resolution_x
    half = math.atan(18 * aspect / lens)
    dist = radius / math.tan(half) / fill
    k = max(1.0, radius / 3)
    for name, loc, energy, size in [("key", (-5, -6, 7), 1400, 6), ("fill", (6, -4, 1), 300, 8),
                                    ("rim", (2, 6, 6), 900, 4), ("top", (0, 0, 9), 250, 10)]:
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy * k * k
        ld.size = size * k
        lamp = link(bpy.data.objects.new(name, ld))
        lamp.location = t + Vector(loc) * k
        lamp.rotation_euler = (t - lamp.location).to_track_quat("-Z", "Y").to_euler()
    cd = bpy.data.cameras.new("cam")
    cd.lens = lens
    if ortho:
        cd.type = "ORTHO"
        cd.ortho_scale = ortho
    cam = link(bpy.data.objects.new("cam", cd))
    e, a = math.radians(elev), math.radians(azim)
    cam.location = t + Vector((dist * math.cos(e) * math.sin(a), -dist * math.cos(e) * math.cos(a), dist * math.sin(e)))
    cam.rotation_euler = (t - cam.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam


def render(name, pad=48):
    path = os.path.join(OUT, name + ".png")
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    trim(path, pad)
    print("WROTE", path)


def trim(path, pad):
    """Crop the transparent margin so the page lays the art out by its real silhouette."""
    import numpy as np
    img = bpy.data.images.load(path)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    ys, xs = np.nonzero(px[:, :, 3] > 0.004)
    y0, y1 = max(0, ys.min() - pad), min(h, ys.max() + pad + 1)
    x0, x1 = max(0, xs.min() - pad), min(w, xs.max() + pad + 1)
    crop = np.ascontiguousarray(px[y0:y1, x0:x1])
    out = bpy.data.images.new(os.path.basename(path), x1 - x0, y1 - y0, alpha=True)
    out.colorspace_settings.name = img.colorspace_settings.name
    out.pixels.foreach_set(crop.ravel())
    out.filepath_raw = path
    out.file_format = "PNG"
    out.save()


# 1. Hero leash: a handle loop, one big sweeping loop with depth, and a snap clip.
def leash():
    reset()
    violet = foam("violet", "#5c4ade")
    sun = gloss("sun", "#ffd731", 0.22)
    ink = gloss("ink", "#111111", 0.35)
    # Handle: a closed-looking loop at the top left that tucks back into the lead.
    handle = [(-3.05, -0.15, 0.25)] + [(-4.4 + 1.25 * math.cos(a), 0.5 * math.sin(a), 2.3 + 1.25 * math.sin(a))
                                       for a in [math.radians(d) for d in range(300, 590, 34)]]
    # Lead: sweeps down, swings toward the camera, loops over itself, then drops to the clip.
    lead = [(-3.6, 0.2, 0.8), (-2.4, -0.6, -0.4), (-0.6, -1.6, -1.1), (1.2, -1.2, -0.2),
            (1.6, 0.2, 1.3), (0.6, 1.2, 1.8), (-0.4, 0.6, 0.6), (0.4, -0.8, -0.6),
            (2.2, -0.6, -1.3), (3.6, 0.0, -1.0), (4.4, 0.0, -1.6)]
    tube("lead", handle + lead, 0.48, violet)
    # A stitched band hides where the handle loop is sewn back onto the lead.
    j0, j1 = Vector((-3.6, 0.2, 0.8)), Vector((-2.4, -0.6, -0.4))
    band = ring("band", 0.56, 0.17, (j0 + j1) / 2 + Vector((0.08, 0, 0.05)), ink)
    band.rotation_euler = (j1 - j0).to_track_quat("Z", "Y").to_euler()
    band.scale = (1, 1, 2.2)
    x, z = 4.55, -2.35
    rounded_box("clip-body", (0.85, 0.7, 1.55), (x, 0, z - 0.25), sun, 0.28)
    ring("clip-hook", 0.52, 0.17, (x, 0, z - 1.35), sun, rot=(math.radians(90), 0, 0))
    rounded_box("clip-gate", (0.2, 0.74, 0.95), (x + 0.48, 0, z - 0.55), ink, 0.09)
    ring("swivel", 0.36, 0.13, (x - 0.05, 0, z + 0.65), sun, rot=(0, math.radians(90), 0))
    lights_and_camera(elev=14, azim=-14, lens=50, fill=0.9)
    render("leash-hero")


# 2. Agent mascot: a soft rounded head with screen eyes, an antenna and a collar ring.
def agent():
    reset()
    lav = foam("lavender", "#e9ccff")
    ink = gloss("screen", "#0d0d0d", 0.12)
    white = gloss("glint", "#ffffff", 0.1)
    sun = foam("sun", "#ffd731", 0.5)
    mint = foam("mint", "#55db9c")
    rounded_box("head", (3.2, 2.5, 2.6), (0, 0, 0), lav, 0.85)
    rounded_box("visor", (2.5, 0.3, 1.25), (0, -1.15, 0.15), ink, 0.45)
    for x in (-0.55, 0.55):
        ball("eye", 0.22, (x, -1.33, 0.2), white, (1, 0.5, 1.35))
    tube("antenna", [(0, 0, 1.2), (0.15, 0, 1.8), (0.45, 0, 2.25)], 0.08, lav)
    ball("bulb", 0.3, (0.48, 0, 2.45), sun)
    ring("collar", 1.25, 0.24, (0, 0, -1.45), mint, rot=(0, 0, 0))
    ring("tag-ring", 0.25, 0.08, (0, -1.3, -1.8), sun, rot=(math.radians(90), 0, 0))
    lights_and_camera(elev=14, azim=-22, lens=50)
    render("agent")


# 3. Verified shield: an inflated shield with a raised tick.
def shield():
    reset()
    mint = foam("mint", "#55db9c")
    white = foam("white", "#ffffff", 0.5)
    cu = bpy.data.curves.new("shield", "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    cu.extrude = 0.35
    cu.bevel_depth = 0.32
    cu.bevel_resolution = 10
    cu.resolution_u = 32
    sp = cu.splines.new("BEZIER")
    pts = [(0, 1.92), (1.0, 1.9), (1.6, 1.62), (1.6, 0.0), (0.95, -1.25), (0, -2.05),
           (-0.95, -1.25), (-1.6, 0.0), (-1.6, 1.62), (-1.0, 1.9)]
    sp.bezier_points.add(len(pts) - 1)
    for i, (bp, (x, y)) in enumerate(zip(sp.bezier_points, pts)):
        bp.co = (x, y, 0)
        bp.handle_left_type = bp.handle_right_type = "VECTOR" if i == 5 else "AUTO"
    sp.use_cyclic_u = True
    ob = link(bpy.data.objects.new("shield", cu))
    ob.data.materials.append(mint)
    ob.rotation_euler = (math.radians(90), 0, 0)
    tick = [(-0.72, -0.8, 0.12), (-0.18, -0.8, -0.42), (0.82, -0.8, 0.78)]
    t = tube("tick", tick, 0.22, white)
    for bp in t.data.splines[0].bezier_points:
        bp.handle_left_type = bp.handle_right_type = "VECTOR"
    for p in (tick[0], tick[2]):
        ball("tick-cap", 0.22, p, white)
    lights_and_camera(elev=8, azim=-24, lens=50)
    render("shield")


# 4. Event pass: a soft card with a punched slot, a photo dot and lines, hanging from a ring.
def pass_card():
    reset()
    sky = foam("sky", "#9fd6ff")
    ink = gloss("ink", "#111111", 0.35)
    white = foam("paper", "#ffffff", 0.55)
    sun = gloss("sun", "#ffd731", 0.22)
    rounded_box("card", (2.6, 0.32, 3.6), (0, 0, 0), sky, 0.16)
    rounded_box("slot", (0.9, 0.36, 0.2), (0, 0, 1.35), ink, 0.09)
    ball("photo", 0.48, (-0.55, -0.15, 0.35), white, (1, 0.25, 1))
    for i, w in enumerate((1.0, 0.7)):
        rounded_box("line", (w, 0.1, 0.18), (0.5 + (w - 1) / 2 + 0.1, -0.16, 0.55 - i * 0.36), white, 0.08)
    for i in range(3):
        rounded_box("bar", (1.9 - i * 0.5, 0.1, 0.2), (-0.35 - i * 0.25 + 0.4, -0.16, -0.5 - i * 0.38), ink, 0.09)
    ring("pass-ring", 0.42, 0.12, (0, 0, 2.05), sun, rot=(math.radians(90), 0, 0))
    lights_and_camera(elev=10, azim=-26, lens=50)
    render("pass")


for fn in (leash, agent, shield, pass_card):
    if not ONLY or fn.__name__ in ONLY:
        fn()
