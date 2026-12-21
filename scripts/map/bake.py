# Lights the Location map's model in Blender (Cycles) and bakes it, as Rivali's map was baked:
#   baked-ground-{near,mid,far}.png   each terrain piece's texture: the ground seen from straight
#                                     above under the sun and sky, with every building's, tree's and
#                                     hill's shadow, and the far trees' crowns (the near ones stand
#                                     in 3D in the app and only cast shadows here)
#   baked-ground-outer.png            the same for the outer ring, out to the airport (outer.mjs)
#   baked-buildings.png               the near buildings' lightmap (their colour, lit and shadowed)
# from what scripts/map/build.mjs made in models-src/map/. Run by scripts/map/pack.mjs, or:
#   Blender -b -P scripts/map/bake.py -- models-src/map/ [--test]
# (--test: small, quick renders, to check the light)
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

args = sys.argv[sys.argv.index('--') + 1:]
WORK = args[0]
TEST = '--test' in args
meta = json.load(open(WORK + 'meta.json'))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=WORK + 'source.glb')
# and the outer ring's buildings (outer.mjs: for the bake only, so in a file of their own)
if os.path.exists(WORK + 'outer-buildings.glb'):
    bpy.ops.import_scene.gltf(filepath=WORK + 'outer-buildings.glb')
obj = {o.name: o for o in bpy.data.objects}


def srgb(hex_):
    c = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1]


# ---------------------------------------------------------------- render settings
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for d in prefs.devices:
    d.use = True
sc.cycles.device = 'GPU'
sc.view_settings.view_transform = 'Standard'
sc.view_settings.look = 'None'
sc.view_settings.exposure = 0
sc.view_settings.gamma = 1
sc.display_settings.display_device = 'sRGB'
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGB'
sc.render.image_settings.color_depth = '8'
sc.render.film_transparent = False
sc.cycles.max_bounces = 3
sc.cycles.diffuse_bounces = 2
sc.cycles.glossy_bounces = 0
sc.cycles.transmission_bounces = 0
sc.cycles.use_denoising = True

# ---------------------------------------------------------------- light: the app's one sun, and the sky
# Calibrated so sunlit flat ground comes out its own colour, and shade a cool blue-grey at about half,
# as the city's shadows were (a multiply towards #4d6185).
az = math.radians(meta['sun']['azimuth'])
el = math.radians(meta['sun']['elevation'])
towards = Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))
sun = bpy.data.lights.new('Sun', 'SUN')
# (a sun of strength E lights a surface facing it to E/π of its colour)
sun.energy = 0.72 * math.pi / math.sin(el)
sun.angle = math.radians(1.2)
sun.color = (1.0, 0.97, 0.92)
sun_obj = bpy.data.objects.new('Sun', sun)
sun_obj.rotation_mode = 'QUATERNION'
sun_obj.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(towards)
sc.collection.objects.link(sun_obj)
world = bpy.data.worlds.new('Sky')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.25, 0.32, 0.46, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.3
sc.world = world


def diffuse(name, colour_node):
    """A rough diffuse material whose colour comes from colour_node(nodes, links) -> socket."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfDiffuse')
    bsdf.inputs['Roughness'].default_value = 1
    nt.links.new(colour_node(nt.nodes, nt.links), bsdf.inputs['Color'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return m


def assign(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)


# ---------------------------------------------------------------- the terrain
# Its colour map, and on the hills the national park's forest: patchy greens, paler on the ridges,
# fading in over the hills' first 16 m so their foot meets the plain's colours.
def terrain_colour(piece):
    img = bpy.data.images.load(WORK + f'ground-{piece}.png')

    def make(nodes, links):
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = img
        tex.interpolation = 'Linear'
        geo = nodes.new('ShaderNodeNewGeometry')
        sep = nodes.new('ShaderNodeSeparateXYZ')
        links.new(geo.outputs['Position'], sep.inputs['Vector'])
        rise = nodes.new('ShaderNodeMapRange')
        rise.interpolation_type = 'SMOOTHSTEP'
        rise.inputs['From Min'].default_value = 0.8
        rise.inputs['From Max'].default_value = 16
        links.new(sep.outputs['Z'], rise.inputs['Value'])
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 0.0016
        noise.inputs['Detail'].default_value = 6
        links.new(geo.outputs['Position'], noise.inputs['Vector'])
        ramp = nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].position = 0.35
        ramp.color_ramp.elements[0].color = srgb('#3f6e3a')
        ramp.color_ramp.elements[1].position = 0.68
        ramp.color_ramp.elements[1].color = srgb('#5d8c47')
        links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
        mix = nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        links.new(rise.outputs['Result'], mix.inputs['Factor'])
        links.new(tex.outputs['Color'], mix.inputs['A'])
        links.new(ramp.outputs['Color'], mix.inputs['B'])
        # mottled, as real ground is: broad patches a little lighter or darker, and a fine grain
        out = mix.outputs['Result']
        for scale, lo, hi in ((0.0045, 0.86, 1.1), (0.11, 0.95, 1.05)):
            n = nodes.new('ShaderNodeTexNoise')
            n.inputs['Scale'].default_value = scale
            n.inputs['Detail'].default_value = 4
            links.new(geo.outputs['Position'], n.inputs['Vector'])
            r = nodes.new('ShaderNodeMapRange')
            r.inputs['From Min'].default_value = 0.3
            r.inputs['From Max'].default_value = 0.7
            r.inputs['To Min'].default_value = lo
            r.inputs['To Max'].default_value = hi
            links.new(n.outputs['Fac'], r.inputs['Value'])
            m = nodes.new('ShaderNodeVectorMath')
            m.operation = 'SCALE'
            links.new(out, m.inputs[0])
            links.new(r.outputs['Result'], m.inputs['Scale'])
            out = m.outputs['Vector']
        return out

    return make


for piece in ('near', 'mid', 'far', 'outer'):
    assign(obj[f'Terrain_{piece.capitalize()}'], diffuse(f'ground-{piece}', terrain_colour(piece)))


# ---------------------------------------------------------------- buildings, bridges, the reserve
def vertex_colour(nodes, links):
    a = nodes.new('ShaderNodeVertexColor')
    return a.outputs['Color']


for name in ('Buildings_Near', 'Buildings_Far', 'Buildings_Paint'):
    if name not in obj:
        continue
    assign(obj[name], diffuse(name, vertex_colour))
    obj[name].visible_camera = False
# the ring's, in the pale tone of the inner square's walls (seen only from above, in its render)
def flat_colour(hex_):
    def make(nodes, links):
        c = nodes.new('ShaderNodeRGB')
        c.outputs['Color'].default_value = srgb(hex_)
        return c.outputs['Color']
    return make


if 'Buildings_Outer' in obj:
    assign(obj['Buildings_Outer'], diffuse('Buildings_Outer', flat_colour('#e3e6e8')))
obj['Casters'].visible_camera = False
assign(obj['Casters'], diffuse('Casters', lambda n, l: n.new('ShaderNodeRGB').outputs['Color']))
# (the curtain under the square's edge is for the app alone: seen from above, a line)
for name in ('Bridges', 'Water', 'Water_Outer', 'Terrain_Edge'):
    bpy.data.objects.remove(obj.pop(name))


# ---------------------------------------------------------------- the trees, instanced
# trees.bin: x y z (the crown's centre, or a cone's base), scale x y z, shape (0 round, 1 cone), near
t = np.fromfile(WORK + 'trees.bin', dtype=np.float32).reshape(-1, 8)
if TEST:
    t = t[np.max(np.abs(t[:, :2]), axis=1) < 1200]
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1)
round_ = bpy.context.object
bpy.ops.mesh.primitive_cone_add(vertices=9, radius1=1, radius2=0, depth=1, location=(0, 0, 0.5))
cone = bpy.context.object
bpy.ops.object.transform_apply(location=True)


def leaf_colour(nodes, links):
    """Each tree its own green, from dark to olive."""
    info = nodes.new('ShaderNodeObjectInfo')
    ramp = nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = srgb('#2c5426')
    ramp.color_ramp.elements[1].color = srgb('#6f8f3a')
    links.new(info.outputs['Random'], ramp.inputs['Fac'])
    return ramp.outputs['Color']


leaf = diffuse('Leaves', leaf_colour)
for proto in (round_, cone):
    assign(proto, leaf)
    proto.hide_render = True
    proto.hide_viewport = True


def tree_points(name, rows, proto, near):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(rows))
    me.vertices.foreach_set('co', rows[:, :3].ravel())
    scale = me.attributes.new('scale', 'FLOAT_VECTOR', 'POINT')
    scale.data.foreach_set('vector', rows[:, 3:6].ravel())
    o = bpy.data.objects.new(name, me)
    sc.collection.objects.link(o)
    o.visible_camera = not near
    gn = bpy.data.node_groups.new(name, 'GeometryNodeTree')
    gn.interface.new_socket('Geometry', in_out='INPUT', socket_type='NodeSocketGeometry')
    gn.interface.new_socket('Geometry', in_out='OUTPUT', socket_type='NodeSocketGeometry')
    nd = gn.nodes
    gi = nd.new('NodeGroupInput')
    go = nd.new('NodeGroupOutput')
    inst = nd.new('GeometryNodeInstanceOnPoints')
    info = nd.new('GeometryNodeObjectInfo')
    info.inputs['Object'].default_value = proto
    attr = nd.new('GeometryNodeInputNamedAttribute')
    attr.data_type = 'FLOAT_VECTOR'
    attr.inputs['Name'].default_value = 'scale'
    spin = nd.new('FunctionNodeRandomValue')
    spin.data_type = 'FLOAT_VECTOR'
    spin.inputs['Min'].default_value = (0, 0, 0)
    spin.inputs['Max'].default_value = (0, 0, 6.283)
    gn.links.new(gi.outputs['Geometry'], inst.inputs['Points'])
    gn.links.new(info.outputs['Geometry'], inst.inputs['Instance'])
    gn.links.new(attr.outputs['Attribute'], inst.inputs['Scale'])
    gn.links.new(spin.outputs['Value'], inst.inputs['Rotation'])
    gn.links.new(inst.outputs['Instances'], go.inputs['Geometry'])
    mod = o.modifiers.new(name, 'NODES')
    mod.node_group = gn


for shape, proto in ((0, round_), (1, cone)):
    for near in (0, 1):
        rows = t[(t[:, 6] == shape) & (t[:, 7] == near)]
        if len(rows):
            tree_points(f'Trees_{shape}_{near}', rows, proto, bool(near))
print(f'[bake] {len(t)} trees', flush=True)
# and the outer ring's (outer.mjs), crowns only, seen in its own render
if os.path.exists(WORK + 'trees-outer.bin'):
    to = np.fromfile(WORK + 'trees-outer.bin', dtype=np.float32).reshape(-1, 8)
    if TEST:
        to = to[:20000]
    tree_points('Trees_Outer', to, round_, False)
    print(f'[bake] {len(to)} trees in the outer ring', flush=True)

# With MAP_SAVE_BLEND=1, the scene as it stands, lit and planted, is saved before the baking, as
# models-src/map/scene.blend: to open in Blender and look round (the bakes themselves run without one).
if os.environ.get('MAP_SAVE_BLEND') == '1':
    bpy.ops.wm.save_as_mainfile(filepath=WORK + 'scene.blend', compress=True)
    print(f'[bake] scene saved: {WORK}scene.blend', flush=True)

# ---------------------------------------------------------------- the ground, from straight above
cam_data = bpy.data.cameras.new('Above')
cam_data.type = 'ORTHO'
cam_data.clip_start = 10
cam_data.clip_end = 6000
cam = bpy.data.objects.new('Above', cam_data)
cam.location = (0, 0, 3000)
sc.collection.objects.link(cam)
sc.camera = cam
sc.cycles.samples = 8 if TEST else 48
halves = {'near': meta['NEAR'], 'mid': meta['MID'], 'far': meta['R'], 'outer': meta['R2']}
# Each render loads only what it shows: the inner pieces without the ring (its large texture), the
# ring without the inner square's buildings and half a million trees. Together, on a 16 GB Mac, the
# GPU ran short and whole rows of tiles came out black (Dec 2026).
# Every building beyond the app's 3D ones (3 km off: build.mjs, LIT) is laid into the ground it stands
# on, roof and shadow, as the ring's are: the far buildings in the near (its corners), mid and far
# pieces, and the near ones of the last 700 m before LIT (Buildings_Paint) in the near piece, for the
# app's near buildings to sink onto over that band (model.js). (Seen from any angle, a building stands
# over its roof's ground, so where it stands its roof never shows.)
# The ring's render keeps the inner square's far ground round its hole, so its edge there takes no sky;
# its trees and buildings reach 2.6 km in over that ground (outer.mjs, OUTER.band), for the app's fade.
RING = ('Terrain_Outer', 'Trees_Outer', 'Buildings_Outer')
inner_things = [o for o in bpy.data.objects if o.type == 'MESH' and o.name not in RING]
ring_things = [o for o in bpy.data.objects if o.name in RING]
was_hidden = {o.name: o.hide_render for o in inner_things}
# MAP_ONLY=outer (a list, with commas) bakes only those pieces, leaving the others' images as they are
# (and skips the buildings' lightmap unless 'buildings' is named): for a change that touches only those.
ONLY = [p for p in os.environ.get('MAP_ONLY', '').split(',') if p]
for piece in ('near', 'mid', 'far', 'outer'):
    if ONLY and piece not in ONLY:
        continue
    for o in inner_things:
        o.hide_render = (o.name != 'Terrain_Far') if piece == 'outer' else was_hidden[o.name]
    for o in ring_things:
        o.hide_render = piece != 'outer'
    obj['Buildings_Far'].visible_camera = piece in ('near', 'mid', 'far')
    if 'Buildings_Paint' in obj:
        obj['Buildings_Paint'].visible_camera = piece == 'near'
    size = 1024 if TEST else meta['TEX'][piece]
    cam_data.ortho_scale = 2 * halves[piece]
    # (the outer ring is only ever seen from high up: fewer samples do)
    sc.cycles.samples = 8 if TEST else (24 if piece == 'outer' else 48)
    # the far and outer pieces render whole: tiled, Cycles parks each tile in a temporary EXR, and
    # Blender 5.3 crashed compressing one (Dec 2026); they fit in memory as they are
    sc.cycles.use_auto_tile = piece in ('near', 'mid')
    sc.render.resolution_x = sc.render.resolution_y = size
    sc.render.resolution_percentage = 100
    sc.render.filepath = WORK + f'baked-ground-{piece}.png'
    print(f'[bake] ground-{piece} ({size} px)', flush=True)
    bpy.ops.render.render(write_still=True)

# (and everything as it was, for the buildings' bake; the painted copies of the near buildings would
# stand in their own light, so they go)
obj['Buildings_Far'].visible_camera = False
for o in inner_things:
    o.hide_render = was_hidden[o.name]
for o in ring_things:
    o.hide_render = True
if 'Buildings_Paint' in obj:
    bpy.data.objects.remove(obj.pop('Buildings_Paint'))

# ---------------------------------------------------------------- the near buildings' lightmap
if ONLY and 'buildings' not in ONLY:
    print('[bake] done', flush=True)
    sys.exit(0)
size = 1024 if TEST else meta['ATLAS']
img = bpy.data.images.new('lightmap', size, size, alpha=False)
m = obj['Buildings_Near'].data.materials[0]
node = m.node_tree.nodes.new('ShaderNodeTexImage')
node.image = img
m.node_tree.nodes.active = node
bpy.ops.object.select_all(action='DESELECT')
obj['Buildings_Near'].select_set(True)
bpy.context.view_layer.objects.active = obj['Buildings_Near']
sc.cycles.samples = 16 if TEST else 128
sc.render.bake.margin = 3
print(f'[bake] buildings ({size} px)', flush=True)
bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT', 'COLOR'}, margin=3, use_clear=True)
img.filepath_raw = WORK + 'baked-buildings.png'
img.file_format = 'PNG'
img.save()
print('[bake] done', flush=True)
