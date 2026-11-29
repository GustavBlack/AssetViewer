# FBX validation — Maya 2023 headless (mayapy).
#
# Usage:
#   mayapy scripts/validateFbxMaya.py <file.fbx> [options]
#
# Options:
#   --expect-meshes N       fail unless N meshes import
#   --expect-materials N    fail unless N materials are assigned to them
#   --expect-textures N     fail unless N file textures are assigned
#   --expect-unit UNIT      fail unless the scene's linear unit is UNIT (cm|m)
#   --pixel-sample          sample the asymmetric-UV fixture's marked corners
#                           through the imported mesh's own UVs (orientation proof);
#                           only meaningful for the uv-orientation artifact
#   --texture PATH          PNG to sample when the file's extracted texture is
#                           unreadable (Maya unpacks embedded media to a temp file)
#
# Prints node/shader/texture counts, the observed unit and each mesh's world
# bounding-box size (whether the numbers arrived unchanged). Exits non-zero when
# an expectation fails or the import raises.
import os
import sys

import maya.cmds as cmds
import maya.standalone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import qaxPixel  # noqa: E402  (path set above; mayapy loads scripts by path)

maya.standalone.initialize()

VALUE_FLAGS = {"--expect-meshes", "--expect-materials", "--expect-textures", "--expect-unit", "--texture"}
POSITIONAL, flag = qaxPixel.parse_args(sys.argv[1:], VALUE_FLAGS)

FILE = POSITIONAL[0] if POSITIONAL else None
EXPECT_MESHES = qaxPixel.as_int(flag, "--expect-meshes")
EXPECT_MATERIALS = qaxPixel.as_int(flag, "--expect-materials")
EXPECT_TEXTURES = qaxPixel.as_int(flag, "--expect-textures")
EXPECT_UNIT = flag("--expect-unit")
PIXEL_SAMPLE = flag("--pixel-sample") is True
TEXTURE_PATH = flag("--texture")


def uv_pairs(component):
    """(u, v) pairs from a `polyEditUV` query.

    Maya 2023 returns FLATTENED PAIRS here regardless of the uValue/vValue flag
    (verified: `.map[3]`, a UV of (0, 1), answers `[0.0, 1.0]` to both), so the
    values are paired rather than the flag trusted.
    """
    values = cmds.polyEditUV(component, query=True, uValue=True) or []
    values = values[:len(values) - (len(values) % 2)]
    return [(values[i], values[i + 1]) for i in range(0, len(values), 2)]


def plus_x_loops(shape):
    """(x, y, z, u, v) for every polygon of `shape` facing +X.

    The fixture's +X quad may arrive triangulated, so all +X-facing polygons
    contribute; `mesh-local` coordinates keep the fixture's authored frame.
    """
    loops = []
    found = False
    for info in cmds.polyInfo(shape + '.f[*]', faceNormals=True) or []:
        head, _, tail = info.partition(':')
        if float(tail.split()[0]) <= 0.9:
            continue
        found = True
        face_vertices = (cmds.polyInfo('%s.f[%s]' % (shape, head.split()[-1]), faceToVertex=True) or [''])[0]
        for token in face_vertices.partition(':')[2].split():
            vertex = '%s.vtx[%s]' % (shape, token)
            position = cmds.pointPosition(vertex, local=True)
            pairs = uv_pairs(cmds.polyListComponentConversion(vertex, fromVertex=True, toUV=True))
            if not pairs:
                continue
            u, v = pairs[0]
            loops.append((position[0], position[1], position[2], u, v))
    return loops if found else None


def mesh_materials(mesh):
    """Distinct surface shaders assigned to `mesh` (Maya's lighting defaults excluded)."""
    names = []
    for engine in cmds.listConnections(mesh, type="shadingEngine") or []:
        for shader in cmds.listConnections("%s.surfaceShader" % engine) or []:
            if shader not in names:
                names.append(shader)
    return names


def mesh_textures(materials):
    files = []
    for material in materials:
        for node in cmds.listConnections(material) or []:
            if cmds.nodeType(node) == "file" and node not in files:
                files.append(node)
    return files


def resolve_texture(texture_nodes, failures):
    for node in texture_nodes:
        path = cmds.getAttr("%s.fileTextureName" % node)
        if path and os.path.exists(path):
            return path
    if TEXTURE_PATH and os.path.exists(TEXTURE_PATH):
        return TEXTURE_PATH
    failures.append("no readable texture file for the pixel sample (nodes=%s)" % texture_nodes)
    return None


def main():
    if FILE is None or not FILE.endswith(".fbx"):
        print("FAIL: pass the .fbx path as the last argument")
        return 2

    cmds.loadPlugin("fbxmaya", quiet=True)
    cmds.file(new=True, force=True)
    try:
        cmds.file(FILE, i=True, type="FBX", ignoreVersion=True, ra=True,
                  mergeNamespacesOnClash=False, namespace="fbximp")
    except Exception as exc:
        print("FAIL: FBX import raised: %s" % exc)
        return 1

    meshes = cmds.ls(type="mesh", long=True) or []
    transforms = cmds.ls(type="transform", long=True) or []
    units = cmds.currentUnit(query=True, linear=True)
    print("IMPORT mesh(es)=%d transform(s)=%d linear unit=%s" % (len(meshes), len(transforms), units))

    assigned_materials = []
    assigned_textures = []
    for mesh in meshes:
        materials = mesh_materials(mesh)
        for material in materials:
            if material not in assigned_materials:
                assigned_materials.append(material)
        for node in mesh_textures(materials):
            if node not in assigned_textures:
                assigned_textures.append(node)
        bbox = cmds.exactWorldBoundingBox(mesh)
        print("MESH %s verts=%d uvsets=%d materials=%s size=(%.4f,%.4f,%.4f)"
              % (mesh, cmds.polyEvaluate(mesh, vertex=True),
                 len(cmds.polyUVSet(mesh, query=True, allUVSets=True) or []),
                 materials, bbox[3] - bbox[0], bbox[4] - bbox[1], bbox[5] - bbox[2]))
    print("SHADERS assigned=%d %s" % (len(assigned_materials), assigned_materials))
    for node in assigned_textures:
        print("TEXTURE %s file='%s'" % (node, cmds.getAttr("%s.fileTextureName" % node)))

    failures = []
    if EXPECT_MESHES is not None and len(meshes) != EXPECT_MESHES:
        failures.append("expected %d mesh(es), imported %d" % (EXPECT_MESHES, len(meshes)))
    if EXPECT_MATERIALS is not None and len(assigned_materials) != EXPECT_MATERIALS:
        failures.append("expected %d material(s), assigned %d" % (EXPECT_MATERIALS, len(assigned_materials)))
    if EXPECT_TEXTURES is not None and len(assigned_textures) != EXPECT_TEXTURES:
        failures.append("expected %d texture(s), assigned %d" % (EXPECT_TEXTURES, len(assigned_textures)))
    if EXPECT_UNIT is not None and units != EXPECT_UNIT:
        failures.append("expected linear unit %s, observed %s" % (EXPECT_UNIT, units))

    if PIXEL_SAMPLE:
        loops = None
        for mesh in meshes:
            loops = plus_x_loops(mesh)
            if loops:
                break
        if not loops:
            failures.append("pixel sample: no +X-facing polygon on any imported mesh")
        else:
            path = resolve_texture(assigned_textures, failures)
            if path is not None:
                try:
                    png = qaxPixel.read_png(path)
                except Exception as exc:
                    failures.append("pixel sample: could not read %s (%s)" % (path, exc))
                else:
                    print("PIXEL-SAMPLE image=%s (%dx%d)" % (path, png[0], png[1]))
                    qaxPixel.check_plus_x_face(loops, lambda u, v: qaxPixel.sample_png(png, u, v), failures)

    if failures:
        for failure in failures:
            print("FAIL: %s" % failure)
        return 1
    print("OK: FBX imported; expectations met")
    return 0


sys.exit(main())
