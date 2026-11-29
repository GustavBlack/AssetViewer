# OpenUSD acceptance check for the USDC-1 crate writer (dev-only: needs usd-core
# in .venv-usd).
#
# Emits a crate through scripts/emitUsdcCrate.ts, opens it with pxr.Usd.Stage.Open,
# runs OpenUSD's validation suite over the stage, flattens it to .usda, prints the
# verdict and exits 0 only when the crate opens, carries the default Xform prim
# and reports no validator errors.
#
# Usage:
#   .venv-usd/Scripts/python.exe scripts/validateUsdCore.py [--crate FILE]
#       [--prim NAME] [--meters-per-unit X] [--usda OUT.usda] [--keep]

import argparse
import os
import shutil
import subprocess
import sys
import tempfile

from pxr import Usd, UsdGeom, UsdShade, UsdUtils

try:
    from pxr import UsdValidation
except ImportError:  # older usd-core without the UsdValidation framework
    UsdValidation = None

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EMIT_SCRIPT = os.path.join('scripts', 'emitUsdcCrate.ts')


def emit_crate(out_path, prim, meters_per_unit, scene=False):
    """Runs the TS writer to produce a crate at `out_path`."""
    cmd = ['npx', 'tsx', EMIT_SCRIPT, '--out', out_path]
    if scene:
        cmd += ['--scene']
    if prim is not None:
        cmd += ['--prim', prim]
    if meters_per_unit is not None:
        cmd += ['--meters-per-unit', str(meters_per_unit)]
    if os.name == 'nt':
        subprocess.run(subprocess.list2cmdline(cmd), cwd=REPO_ROOT, shell=True, check=True)
    else:
        subprocess.run(cmd, cwd=REPO_ROOT, check=True)


def run_validators(stage):
    """Runs whichever OpenUSD validation suite this usd-core build ships."""
    if hasattr(UsdUtils, 'ComplianceChecker'):
        checker = UsdUtils.ComplianceChecker(arkit=False, skipARKitRootLayerCheck=True)
        checker.CheckCompliance(stage)
        return list(checker.GetErrors()), list(checker.GetWarnings()), 'UsdUtils.ComplianceChecker'

    if UsdValidation is None:
        return [], [], 'no validation suite available in this usd-core build'

    registry = UsdValidation.ValidationRegistry()
    names = [meta.name for meta in registry.GetAllValidatorMetadata() if not meta.isSuite]
    context = UsdValidation.ValidationContext(registry.GetOrLoadValidatorsByName(names))

    errors = []
    warnings = []
    for diagnostic in context.Validate(stage):
        message = '{}: {}'.format(diagnostic.GetValidator().GetMetadata().name, diagnostic.GetMessage())
        if diagnostic.GetType() == UsdValidation.ValidationErrorType.Error:
            errors.append(message)
        else:
            warnings.append('{} [{}]'.format(message, diagnostic.GetType()))
    return errors, warnings, 'UsdValidation ({} registered validators)'.format(len(names))


def check_scene(stage, failures):
    """Content checks for the USDC-2 scene smoke export (meshes + materials)."""
    prims = list(stage.Traverse())
    meshes = [prim for prim in prims if str(prim.GetTypeName()) == 'Mesh']
    print('scene check: {} Mesh prim(s)'.format(len(meshes)))
    if len(meshes) < 2:
        failures.append('expected at least 2 Mesh prims, found {}'.format(len(meshes)))
        return

    bound = 0
    for prim in prims:
        if str(prim.GetTypeName()) not in ('Mesh', 'GeomSubset'):
            continue
        mesh = UsdGeom.Mesh(prim) if str(prim.GetTypeName()) == 'Mesh' else None
        if mesh is not None:
            points = mesh.GetPointsAttr().Get()
            counts = mesh.GetFaceVertexCountsAttr().Get()
            indices = mesh.GetFaceVertexIndicesAttr().Get()
            interpolation = mesh.GetNormalsInterpolation()
            print('  {} points={} faces={} indices={} normals={}'.format(
                prim.GetPath(),
                len(points) if points else 0,
                len(counts) if counts else 0,
                len(indices) if indices else 0,
                interpolation,
            ))
            if not points:
                failures.append('{}: points is empty'.format(prim.GetPath()))
            if not counts or sum(int(c) for c in counts) != len(indices or []):
                failures.append('{}: faceVertexCounts does not match faceVertexIndices'.format(prim.GetPath()))
            if indices and max(int(i) for i in indices) >= len(points or []):
                failures.append('{}: faceVertexIndices exceed the point count'.format(prim.GetPath()))
            st = UsdGeom.PrimvarsAPI(prim).GetPrimvar('st')
            if st and st.GetInterpolation() != UsdGeom.Tokens.vertex:
                failures.append('{}: st interpolation is {!r}, expected vertex'.format(
                    prim.GetPath(), st.GetInterpolation()))

        material, _rel = UsdShade.MaterialBindingAPI(prim).ComputeBoundMaterial()
        if not material:
            # A mesh whose faces are partitioned into GeomSubsets binds through
            # those subsets instead of a direct binding.
            subsets = [child for child in prim.GetChildren() if str(child.GetTypeName()) == 'GeomSubset']
            resolved = [child for child in subsets
                        if UsdShade.MaterialBindingAPI(child).ComputeBoundMaterial()[0]]
            if resolved:
                print('  {} -> {} partitioned GeomSubset binding(s)'.format(prim.GetPath(), len(resolved)))
                continue
            failures.append('{}: no material binding resolves'.format(prim.GetPath()))
            continue
        bound += 1
        surface = material.ComputeSurfaceSource()
        print('  {} -> material {} (surface {})'.format(prim.GetPath(), material.GetPath(), surface[0]))
        if not surface[0]:
            failures.append('{}: bound material {} has no UsdPreviewSurface source'.format(
                prim.GetPath(), material.GetPath()))

    if bound == 0:
        failures.append('no prim resolved a material binding')
    print('scene check: {} prim(s) with a resolved material binding'.format(bound))


def check_stage_facts(stage, failures, expect_meters_per_unit, expect_up_axis, label='stage'):
    """Prim-tree / units / binding-target assertions shared by every mode.

    These are the flattened-stage facts the QAX-1 matrix is about: the stage
    opens, declares its unit and up axis, the defaultPrim resolves to an Xform,
    every Mesh is topologically consistent, and every mesh or GeomSubset binds a
    material that actually resolves to a UsdPreviewSurface source.
    """
    meters_per_unit = stage.GetMetadata('metersPerUnit')
    up_axis = str(stage.GetMetadata('upAxis'))
    print('  {} metersPerUnit: {} upAxis: {}'.format(label, meters_per_unit, up_axis))
    if expect_meters_per_unit is not None and abs(float(meters_per_unit or 0) - expect_meters_per_unit) > 1e-9:
        failures.append('{}: metersPerUnit is {}, expected {}'.format(label, meters_per_unit, expect_meters_per_unit))
    if up_axis != expect_up_axis:
        failures.append('{}: upAxis is {!r}, expected {!r}'.format(label, up_axis, expect_up_axis))

    default_prim = stage.GetDefaultPrim()
    if not default_prim:
        failures.append('{}: stage has no defaultPrim'.format(label))
        return
    if str(default_prim.GetTypeName()) != 'Xform':
        failures.append('{}: defaultPrim {} is a {!r}, expected an Xform'.format(
            label, default_prim.GetPath(), str(default_prim.GetTypeName())))

    default_path = str(default_prim.GetPath())
    meshes = 0
    bound = 0
    for prim in stage.Traverse():
        prim_path = str(prim.GetPath())
        if not prim_path.startswith(default_path):
            failures.append('{}: prim {} is outside the defaultPrim {}'.format(label, prim_path, default_path))
        type_name = str(prim.GetTypeName())
        if type_name != 'Mesh':
            continue
        meshes += 1
        mesh = UsdGeom.Mesh(prim)
        points = mesh.GetPointsAttr().Get() or []
        counts = mesh.GetFaceVertexCountsAttr().Get() or []
        indices = mesh.GetFaceVertexIndicesAttr().Get() or []
        if not points:
            failures.append('{}: {} has no points'.format(label, prim_path))
        if not counts or sum(int(c) for c in counts) != len(indices):
            failures.append('{}: {} faceVertexCounts does not match faceVertexIndices'.format(label, prim_path))
        if indices and max(int(i) for i in indices) >= len(points):
            failures.append('{}: {} faceVertexIndices exceed the point count'.format(label, prim_path))
        extent = mesh.GetExtentAttr().Get()
        if extent is None:
            failures.append('{}: {} has no extent'.format(label, prim_path))
        st = UsdGeom.PrimvarsAPI(prim).GetPrimvar('st')
        if st and st.Get() and st.GetInterpolation() != UsdGeom.Tokens.vertex:
            failures.append('{}: {} st interpolation is {!r}, expected vertex'.format(
                label, prim_path, st.GetInterpolation()))

        material, _relationship = UsdShade.MaterialBindingAPI(prim).ComputeBoundMaterial()
        if not material:
            subsets = [child for child in prim.GetChildren() if str(child.GetTypeName()) == 'GeomSubset']
            resolved = [child for child in subsets
                        if UsdShade.MaterialBindingAPI(child).ComputeBoundMaterial()[0]]
            if len(resolved) == len(subsets) and resolved:
                print('  {} {} -> {} partitioned GeomSubset binding(s)'.format(
                    label, prim_path, len(resolved)))
                material, _relationship = UsdShade.MaterialBindingAPI(resolved[0]).ComputeBoundMaterial()
            else:
                failures.append('{}: {} has no material binding'.format(label, prim_path))
                continue
        # binding target: the relationship must name an existing material with a surface source
        if material:
            bound += 1
            surface = material.ComputeSurfaceSource()[0]
            print('  {} {} -> {} (surface {})'.format(label, prim_path, material.GetPath(), surface))
            if not surface:
                failures.append('{}: bound material {} has no UsdPreviewSurface source'.format(
                    label, material.GetPath()))

    print('  {} meshes={} resolved material binding(s)={}'.format(label, meshes, bound))
    if meshes == 0:
        failures.append('{}: no Mesh prims'.format(label))
    if bound == 0:
        failures.append('{}: no prim resolved a material binding'.format(label))


def check_texture_references(stage, crate_dir, failures, label='stage'):
    """Every `inputs:file` asset must resolve next to the layer (package layout)."""
    references = 0
    for prim in stage.Traverse():
        if str(prim.GetTypeName()) != 'Shader':
            continue
        # Read the attribute directly: OpenUSD's UsdShade.Shader.GetInput() wants
        # the bare name and returns an empty value for 'inputs:file'.
        attribute = prim.GetAttribute('inputs:file')
        asset = attribute.Get() if attribute else None
        if asset is None:
            continue
        references += 1
        relative = str(asset.path)
        resolved = os.path.join(crate_dir, relative.replace('/', os.sep))
        exists = os.path.exists(resolved)
        print('  {} texture reference {} -> {} ({})'.format(
            label, relative, 'resolved' if exists else 'MISSING', resolved))
        if not exists:
            failures.append('{}: texture reference {} does not resolve next to the layer'.format(label, relative))
    return references


def check_matrix(directory, failures):
    """Validates the QAX-1 matrix artifacts emitted by scripts/emitQaxFixtures.ts."""
    artifacts = sorted(
        entry for entry in os.listdir(directory)
        if os.path.isfile(os.path.join(directory, entry, 'model.usdc'))
    )
    if not artifacts:
        failures.append('no <id>/model.usdc artifacts under {}'.format(directory))
        return
    for artifact in artifacts:
        crate_path = os.path.join(directory, artifact, 'model.usdc')
        print('--- matrix artifact {} ({})'.format(artifact, crate_path))
        stage = Usd.Stage.Open(crate_path)
        if not stage:
            failures.append('{}: Usd.Stage.Open returned no stage'.format(artifact))
            continue
        check_stage_facts(stage, failures, 1.0, 'Y', artifact)
        check_texture_references(stage, os.path.dirname(crate_path), failures, artifact)
        errors, warnings, suite = run_validators(stage)
        print('  {} validation suite: {} ({} error(s), {} warning(s))'.format(
            artifact, suite, len(errors), len(warnings)))
        for message in errors:
            failures.append('{}: {}'.format(artifact, message))


def main():
    parser = argparse.ArgumentParser(description='OpenUSD acceptance check for the USDC crate writer.')
    parser.add_argument('--scene', action='store_true',
                        help='validate the USDC-2 scene smoke export (parented cube, materials, textures)')
    parser.add_argument('--matrix', help='validate every <DIR>/<id>/model.usdc of the QAX-1 matrix')
    parser.add_argument('--crate', help='validate an existing crate instead of emitting one')
    parser.add_argument('--prim', help='prim name to emit (defaults to the writer default)')
    parser.add_argument('--meters-per-unit', type=float, help='metersPerUnit option to emit with')
    parser.add_argument('--usda', help='write the flattened stage to this path')
    parser.add_argument('--keep', action='store_true', help='keep the emitted crate file')
    args = parser.parse_args()

    if args.matrix:
        directory = os.path.abspath(args.matrix)
        if not os.path.isdir(directory):
            print('FAIL: matrix directory not found: {}'.format(directory))
            return 2
        print('matrix: {}'.format(directory))
        failures = []
        check_matrix(directory, failures)
        if failures:
            for failure in failures:
                print('FAIL: {}'.format(failure))
            return 1
        print('OK: every matrix artifact opens, declares Y-up meters, and binds resolvable materials')
        return 0

    workdir = None
    if args.crate:
        crate_path = os.path.abspath(args.crate)
        if not os.path.exists(crate_path):
            print('FAIL: crate not found: {}'.format(crate_path))
            return 2
    else:
        workdir = tempfile.mkdtemp(prefix='usdc-validate-')
        crate_path = os.path.join(workdir, 'crate.usdc')
        emit_crate(crate_path, args.prim, args.meters_per_unit, args.scene)
        if not os.path.exists(crate_path):
            print('FAIL: emitter produced no file at {}'.format(crate_path))
            return 2

    print('crate: {} ({} bytes)'.format(crate_path, os.path.getsize(crate_path)))

    stage = Usd.Stage.Open(crate_path)
    if not stage:
        print('FAIL: Usd.Stage.Open returned no stage (crate not readable)')
        return 1

    failures = []

    default_prim = stage.GetDefaultPrim()
    default_path = str(default_prim.GetPath()) if default_prim else ''
    print('defaultPrim: {!r}'.format(default_path))
    if not default_path:
        failures.append('stage has no defaultPrim')
    elif args.crate is None and args.prim is None and args.scene and default_path != '/Scene':
        failures.append("scene export's defaultPrim is {!r}, expected '/Scene'".format(default_path))
    elif args.crate is None and args.prim is None and not args.scene and default_path != '/Root':
        failures.append("default crate's defaultPrim is {!r}, expected '/Root'".format(default_path))

    meters_per_unit = stage.GetMetadata('metersPerUnit')
    up_axis = str(stage.GetMetadata('upAxis'))
    print('metersPerUnit: {}'.format(meters_per_unit))
    print('upAxis: {}'.format(up_axis))
    expected_meters_per_unit = args.meters_per_unit if args.meters_per_unit is not None else (None if args.crate else 1.0)
    if expected_meters_per_unit is not None and abs(float(meters_per_unit or 0) - expected_meters_per_unit) > 1e-9:
        failures.append('metersPerUnit is {}, expected {}'.format(meters_per_unit, expected_meters_per_unit))
    if up_axis != 'Y':
        failures.append("upAxis is {!r}, expected 'Y'".format(up_axis))

    print('prims:')
    prims = list(stage.Traverse())
    for prim in prims:
        print('  {} {} {}'.format(prim.GetPath(), prim.GetTypeName(), prim.GetSpecifier()))
    if default_path:
        prim = stage.GetPrimAtPath(default_path)
        if not prim or not prim.IsValid():
            failures.append('defaultPrim {!r} does not resolve to a prim'.format(default_path))
        elif str(prim.GetTypeName()) != 'Xform':
            failures.append('defaultPrim {!r} is a {!r}, expected an Xform'.format(default_path, str(prim.GetTypeName())))

    flattened = stage.Flatten().ExportToString()
    print('flattened .usda:')
    print(flattened)
    if default_path and 'def Xform "{}"'.format(os.path.basename(default_path)) not in flattened:
        failures.append('flattened stage does not define def Xform "{}"'.format(os.path.basename(default_path)))
    if args.usda:
        with open(args.usda, 'w', encoding='utf-8') as handle:
            handle.write(flattened)
        print('wrote {}'.format(args.usda))

    errors, warnings, suite = run_validators(stage)
    print('validation suite: {}'.format(suite))
    for message in warnings:
        print('WARNING: {}'.format(message))
    for message in errors:
        print('ERROR: {}'.format(message))
    if errors:
        failures.append('{} validation error(s)'.format(len(errors)))

    if args.scene:
        check_scene(stage, failures)

    if workdir and not args.keep:
        shutil.rmtree(workdir, ignore_errors=True)
    elif workdir:
        print('kept crate at {}'.format(crate_path))

    if failures:
        for failure in failures:
            print('FAIL: {}'.format(failure))
        return 1
    print('OK: crate opens, compliance is clean, flattened stage shows {}'.format(default_path))
    return 0


if __name__ == '__main__':
    sys.exit(main())
