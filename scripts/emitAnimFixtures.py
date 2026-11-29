# 0.5.0 animation fixtures — run with Blender (4.4+), headless:
#
#   blender --background --python scripts/emitAnimFixtures.py -- test-assets/fixtures
#
# Writes small animated files that exercise the import pipeline, the bundling
# rule and the forced start-frame normalization:
#
#   anim-cube-f0.fbx        cube sliding on X, frames 0-48 @ 24 fps
#   anim-cone-f1001.fbx     cone spinning + rising, frames 1001-1060 (late start)
#   anim-pair-f0.fbx        two animated objects in ONE file (one block)
#   anim-ball-f0.glb        ball bouncing, frames 0-36
#   anim-two-actions.glb    two objects, one glTF animation each (bundled)
#   anim-torus-f8000.glb    torus spinning, frames 8000-8030 (very late start)
import math
import os
import sys

import bpy

out_dir = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'test-assets/fixtures'
out_dir = os.path.abspath(out_dir)
os.makedirs(out_dir, exist_ok=True)


def reset(frame_start, frame_end):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.render.fps_base = 1.0
    scene.frame_start = frame_start
    scene.frame_end = frame_end
    return scene


def material(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    if bsdf:
        bsdf.inputs['Base Color'].default_value = (rgb[0], rgb[1], rgb[2], 1.0)
    return mat


def key(obj, frame, location=None, rotation=None, scale=None):
    if location is not None:
        obj.location = location
        obj.keyframe_insert('location', frame=frame)
    if rotation is not None:
        obj.rotation_euler = rotation
        obj.keyframe_insert('rotation_euler', frame=frame)
    if scale is not None:
        obj.scale = scale
        obj.keyframe_insert('scale', frame=frame)


def add(kind, name, rgb, **kwargs):
    getattr(bpy.ops.mesh, kind)(**kwargs)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(material(name + 'Mat', rgb))
    return obj


def export_fbx(name):
    path = os.path.join(out_dir, name)
    bpy.ops.export_scene.fbx(
        filepath=path,
        bake_anim=True,
        bake_anim_use_all_actions=False,
        bake_anim_use_nla_strips=False,
        bake_anim_simplify_factor=0.0,
        add_leaf_bones=False,
        path_mode='COPY',
        embed_textures=False,
    )
    print('WROTE', path, os.path.getsize(path))


def export_glb(name):
    path = os.path.join(out_dir, name)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_animations=True)
    print('WROTE', path, os.path.getsize(path))


# --- cube, frames 0-48 -----------------------------------------------------------
reset(0, 48)
cube = add('primitive_cube_add', 'Cube', (0.37, 0.63, 0.58), size=1.0, location=(0, 0, 0.5))
key(cube, 0, location=(-2, 0, 0.5))
key(cube, 24, location=(2, 0, 0.5))
key(cube, 48, location=(-2, 0, 0.5))
export_fbx('anim-cube-f0.fbx')

# --- cone, frames 1001-1060 ------------------------------------------------------
reset(1001, 1060)
cone = add('primitive_cone_add', 'Cone', (0.81, 0.55, 0.37), radius1=0.6, depth=1.2, location=(0, 2, 0.6))
key(cone, 1001, location=(0, 2, 0.6), rotation=(0, 0, 0))
key(cone, 1030, location=(0, 2, 2.0), rotation=(0, 0, math.pi))
key(cone, 1060, location=(0, 2, 0.6), rotation=(0, 0, 2 * math.pi))
export_fbx('anim-cone-f1001.fbx')

# --- two animated objects in one FBX ---------------------------------------------
reset(0, 60)
left = add('primitive_cube_add', 'Left', (0.37, 0.63, 0.58), size=0.8, location=(-1.5, -2, 0.4))
right = add('primitive_cylinder_add', 'Right', (0.81, 0.55, 0.37), radius=0.4, depth=1.0, location=(1.5, -2, 0.5))
key(left, 0, location=(-1.5, -2, 0.4))
key(left, 30, location=(-1.5, -2, 2.0))
key(left, 60, location=(-1.5, -2, 0.4))
key(right, 10, scale=(1, 1, 1))
key(right, 40, scale=(1, 1, 2.5))
key(right, 60, scale=(1, 1, 1))
export_fbx('anim-pair-f0.fbx')

# --- ball, frames 0-36 (GLB) -----------------------------------------------------
reset(0, 36)
ball = add('primitive_uv_sphere_add', 'Ball', (0.81, 0.36, 0.34), radius=0.5, segments=24, ring_count=12, location=(2, 2, 0.5))
key(ball, 0, location=(2, 2, 0.5))
key(ball, 18, location=(2, 2, 2.5))
key(ball, 36, location=(2, 2, 0.5))
export_glb('anim-ball-f0.glb')

# --- two objects, two actions (GLB) ----------------------------------------------
reset(0, 48)
a = add('primitive_cube_add', 'BoxA', (0.37, 0.63, 0.58), size=0.7, location=(-2, 2, 0.35))
b = add('primitive_ico_sphere_add', 'IcoB', (0.81, 0.64, 0.31), radius=0.45, location=(-2, 3.5, 0.45))
key(a, 0, rotation=(0, 0, 0))
key(a, 48, rotation=(0, 0, math.pi))
key(b, 12, location=(-2, 3.5, 0.45))
key(b, 36, location=(-2, 3.5, 2.0))
export_glb('anim-two-actions.glb')

# --- torus, frames 8000-8030 (GLB) -----------------------------------------------
reset(8000, 8030)
torus = add('primitive_torus_add', 'Torus', (0.55, 0.52, 0.80), major_radius=0.6, minor_radius=0.18, location=(0, -2, 1.0))
key(torus, 8000, rotation=(0, 0, 0))
key(torus, 8030, rotation=(math.pi, 0, 0))
export_glb('anim-torus-f8000.glb')
