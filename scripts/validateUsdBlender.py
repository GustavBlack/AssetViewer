# USD validation — Blender headless import (version-tolerant: 4.x and 5.x).
#
# Usage:
#   blender -b --python scripts/validateUsdBlender.py -- <file.usdc> [options]
#
# Options:
#   --expect-meshes N       fail unless N meshes import
#   --expect-materials N    fail unless N materials import
#   --expect-textures N     fail unless N texture images import
#   --pixel-sample          sample the asymmetric-UV fixture's marked corners
#                           through the imported mesh's own UVs (orientation proof);
#                           only meaningful for the uv-orientation artifact
#   --texture PATH          PNG to sample when the crate's texture reference
#                           cannot be resolved (package layout puts it in textures/)
#
# Complements scripts/validateUsdCore.py: OpenUSD is the schema/compliance
# oracle, Blender's USD importer is the DCC-side geometry + material oracle.
# Exit code 0 only when the import succeeds and every supplied expectation holds.
import os
import sys
import traceback

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import qaxPixel  # noqa: E402  (path set above; Blender loads scripts by path)

VALUE_FLAGS = {"--expect-meshes", "--expect-materials", "--expect-textures", "--texture"}
POSITIONAL, flag = qaxPixel.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [], VALUE_FLAGS)

FILE = POSITIONAL[0] if POSITIONAL else None
EXPECT_MESHES = qaxPixel.as_int(flag, "--expect-meshes")
EXPECT_MATERIALS = qaxPixel.as_int(flag, "--expect-materials")
EXPECT_TEXTURES = qaxPixel.as_int(flag, "--expect-textures")
PIXEL_SAMPLE = flag("--pixel-sample") is True
TEXTURE_PATH = flag("--texture")

SKIP_IMAGES = ("Render Result", "Viewer Node")


def import_usd(path):
    """Blender's USD importer operator name has moved between releases."""
    for operator in ("usd_import", "usd"):
        op = getattr(bpy.ops.wm, operator, None)
        if op is not None:
            try:
                op(filepath=path)
                return None
            except AttributeError:
                continue
    for operator in ("usd_import", "usd"):
        op = getattr(bpy.ops.import_scene, operator, None)
        if op is not None:
            op(filepath=path)
            return None
    return "no USD import operator available in this Blender build"


def sample_image(image, u, v):
    """Pixel at a bottom-origin UV (Blender's `pixels` row 0 is the bottom row)."""
    width, height = image.size
    x = min(width - 1, max(0, int(u * width)))
    y = min(height - 1, max(0, int(v * height)))
    index = (y * width + x) * 4
    pixels = image.pixels
    return pixels[index], pixels[index + 1], pixels[index + 2]


def mesh_loops(mesh, polygon):
    """(local position, uv) for each loop of `polygon`, in Blender's local frame."""
    uv_data = mesh.data.uv_layers[0].data
    for loop_index in polygon.loop_indices:
        co = mesh.data.vertices[mesh.data.loops[loop_index].vertex_index].co
        yield co, uv_data[loop_index].uv


def pick_image(failures):
    if TEXTURE_PATH:
        if not os.path.exists(TEXTURE_PATH):
            failures.append("texture not found: %s" % TEXTURE_PATH)
            return None
        return bpy.data.images.load(TEXTURE_PATH, check_existing=False)
    candidates = [image for image in bpy.data.images
                  if image.name not in SKIP_IMAGES and image.size[0] > 0 and image.size[1] > 0]
    if candidates:
        return candidates[0]
    texture_dir = os.path.join(os.path.dirname(FILE or "."), "textures")
    if os.path.isdir(texture_dir):
        for name in sorted(os.listdir(texture_dir)):
            if name.lower().endswith(".png"):
                return bpy.data.images.load(os.path.join(texture_dir, name), check_existing=False)
    failures.append("no texture image could be found for the pixel sample")
    return None


def main():
    if FILE is None:
        print("FAIL: no file argument")
        return 2

    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        error = import_usd(FILE)
    except Exception as exc:
        print("FAIL: USD import raised: %s" % exc)
        traceback.print_exc()
        return 1
    if error is not None:
        print("FAIL: %s" % error)
        return 1

    objects = list(bpy.data.objects)
    meshes = [obj for obj in objects if obj.type == "MESH"]
    materials = list(bpy.data.materials)
    images = [image for image in bpy.data.images if image.name not in SKIP_IMAGES]

    scale_length = bpy.context.scene.unit_settings.scale_length
    print("IMPORT object(s)=%d mesh(es)=%d material(s)=%d texture(s)=%d"
          % (len(objects), len(meshes), len(materials), len(images)))
    print("UNIT system=%s scale_length=%s" % (bpy.context.scene.unit_settings.system, scale_length))
    for mesh in meshes:
        print("MESH '%s' verts=%d uvsets=%d normals=%s material_slots=%d size=(%.4f,%.4f,%.4f)"
              % (mesh.name, len(mesh.data.vertices), len(mesh.data.uv_layers),
                 bool(mesh.data.polygons and mesh.data.polygons[0].normal.length > 0),
                 len(mesh.material_slots),
                 mesh.dimensions[0], mesh.dimensions[1], mesh.dimensions[2]))
    for image in images:
        print("TEXTURE '%s' size=%dx%d source=%s filepath='%s'"
              % (image.name, image.size[0], image.size[1], image.source, image.filepath))
    for material in materials:
        uses_nodes = material.use_nodes if hasattr(material, "use_nodes") else False
        shader = ""
        if uses_nodes:
            for node in material.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    shader = "Principled"
                    break
        print("MATERIAL '%s' nodes=%s shader=%s" % (material.name, uses_nodes, shader))

    failures = []
    if EXPECT_MESHES is not None and len(meshes) != EXPECT_MESHES:
        failures.append("expected %d mesh(es), imported %d" % (EXPECT_MESHES, len(meshes)))
    if EXPECT_MATERIALS is not None and len(materials) != EXPECT_MATERIALS:
        failures.append("expected %d material(s), imported %d" % (EXPECT_MATERIALS, len(materials)))
    if EXPECT_TEXTURES is not None and len(images) != EXPECT_TEXTURES:
        failures.append("expected %d texture(s), imported %d" % (EXPECT_TEXTURES, len(images)))

    if PIXEL_SAMPLE:
        target = next((mesh for mesh in meshes if mesh.data.uv_layers), None)
        if target is None:
            failures.append("pixel sample: no imported mesh carries a UV layer")
        else:
            image = pick_image(failures)
            if image is not None:
                loops = qaxPixel.plus_x_face_loops(
                    (polygon.normal.x,
                     [(co.x, co.y, co.z, uv[0], uv[1])
                      for co, uv in mesh_loops(target, polygon)])
                    for polygon in target.data.polygons)
                if loops is None:
                    failures.append("pixel sample: no +X-facing polygon on '%s'" % target.name)
                else:
                    qaxPixel.check_plus_x_face(loops, lambda u, v: sample_image(image, u, v), failures)

    if not meshes and not failures:
        print("OK-EMPTY: imported %d object(s), no meshes: %s" % (len(objects), [obj.name for obj in objects]))
        return 0
    if failures:
        for failure in failures:
            print("FAIL: %s" % failure)
        return 1
    print("OK: USD imported; expectations met")
    return 0


sys.exit(main())
