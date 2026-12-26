"""Build selectable Blender objects from the validated Orson asset geometry DSL."""

import math
from contextlib import contextmanager

import bmesh
import bpy
from mathutils import Euler, Matrix, Quaternion, Vector


def _transform(data):
    return (
        Matrix.Translation(data.get("location", (0, 0, 0)))
        @ Euler(data.get("rotation", (0, 0, 0)), "XYZ").to_matrix().to_4x4()
    )


def _linear_color(value):
    rgb = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb) + (1.0,)


def _material(part):
    mat = bpy.data.materials.new(part["name"])
    mat.diffuse_color = _linear_color(part["color"])
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = mat.diffuse_color
    shader.inputs["Metallic"].default_value = part["metalness"]
    shader.inputs["Roughness"].default_value = part["roughness"]
    options = part.get("material", {})
    shader.inputs["Transmission Weight"].default_value = options.get("transmission", 0)
    shader.inputs["Coat Weight"].default_value = options.get("coat", 0)
    shader.inputs["IOR"].default_value = options.get("ior", 1.45)

    pattern = options.get("pattern")
    if pattern:
        texture_type, output = {
            "noise": ("ShaderNodeTexNoise", "Fac"),
            "bands": ("ShaderNodeTexWave", "Fac"),
            "checker": ("ShaderNodeTexChecker", "Fac"),
        }[pattern["kind"]]
        texture = nodes.new(texture_type)
        texture.inputs["Scale"].default_value = pattern["scale"]
        coords = nodes.new("ShaderNodeTexCoord")
        links.new(coords.outputs["Object"], texture.inputs["Vector"])
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = mat.diffuse_color
        ramp.color_ramp.elements[1].color = _linear_color(pattern["color"])
        links.new(texture.outputs[output], ramp.inputs["Fac"])
        links.new(ramp.outputs["Color"], shader.inputs["Base Color"])
        if pattern.get("bump", 0):
            bump = nodes.new("ShaderNodeBump")
            bump.inputs["Strength"].default_value = min(1.0, pattern["bump"] * 2.4)
            bump.inputs["Distance"].default_value = min(0.025, 1.1 / pattern["scale"])
            if pattern["kind"] == "noise" and pattern["scale"] >= 30:
                # A coarser wrinkle normal survives downsampling of fine material grain.
                folds = nodes.new("ShaderNodeTexNoise")
                folds.inputs["Scale"].default_value = pattern["scale"] / 10
                folds.inputs["Detail"].default_value = 2
                folds.inputs["Distortion"].default_value = 0.3
                links.new(coords.outputs["Object"], folds.inputs["Vector"])
                crease = nodes.new("ShaderNodeValToRGB")
                crease.color_ramp.elements[0].position = .34
                crease.color_ramp.elements[1].position = .63
                crease.color_ramp.elements.new(.5).color = (.95,.95,.95,1)
                crease.color_ramp.elements[0].color = (.35,.35,.35,1)
                crease.color_ramp.elements[-1].color = (.35,.35,.35,1)
                links.new(folds.outputs["Fac"], crease.inputs["Fac"])
                broad = nodes.new("ShaderNodeBump")
                broad.inputs["Strength"].default_value = min(.5, pattern["bump"] * 1.4)
                broad.inputs["Distance"].default_value = min(.028, 2 / pattern["scale"])
                links.new(crease.outputs["Color"], broad.inputs["Height"])
                links.new(broad.outputs["Normal"], bump.inputs["Normal"])
            links.new(texture.outputs[output], bump.inputs["Height"])
            links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return mat


def _ring_faces(rings, closed=False, cap=False):
    faces = []
    pairs = zip(rings, rings[1:] + (rings[:1] if closed else []))
    for a, b in pairs:
        width = max(len(a), len(b))
        for i in range(width):
            j = (i + 1) % width
            # Axis rings have one shared vertex, so adjoining faces are triangles.
            face = (a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)])
            face = tuple(dict.fromkeys(face))
            if len(face) >= 3:
                faces.append(face)
    if cap and not closed:
        faces.extend((tuple(reversed(rings[0])), tuple(rings[-1])))
    return faces


def _lathe(geometry):
    vertices, rings = [], []
    segments = geometry.get("segments", 96)
    for radius, z in geometry["profile"]:
        angles = (math.tau * i / segments for i in range(segments if radius else 1))
        ring = [(radius * math.cos(t), radius * math.sin(t), z) for t in angles]
        rings.append(list(range(len(vertices), len(vertices) + len(ring))))
        vertices.extend(ring)
    return vertices, _ring_faces(rings, geometry.get("closed", False))


def _contour(geometry):
    # Sampling with even angular spacing in the base ellipse keeps corners rounded.
    vertices, rings = [], []
    power = 2.0 / geometry.get("exponent", 2)
    def curve(value):
        return math.copysign(abs(value) ** power, value)
    for z, rx, ry, *offset in geometry["levels"]:
        cx, cy = offset or (0, 0)
        rings.append(list(range(len(vertices), len(vertices) + 96)))
        for i in range(96):
            angle = math.tau * i / 96
            vertices.append((cx + rx * curve(math.cos(angle)), cy + ry * curve(math.sin(angle)), z))
    return vertices, _ring_faces(rings, geometry.get("closed", False), cap=True)


def _sweep(geometry):
    path = [Vector(point) for point in geometry["path"]]
    closed = geometry.get("closed", False)
    radii = geometry["radii"]
    sides = geometry.get("sides", 24)
    section = geometry.get("section") or [
        (math.cos(math.tau * i / sides), math.sin(math.tau * i / sides))
        for i in range(sides)
    ]

    tangents = []
    for i, point in enumerate(path):
        incoming = (point - path[i - 1]).normalized() if i or closed else None
        outgoing = (path[(i + 1) % len(path)] - point).normalized() if i + 1 < len(path) or closed else None
        if incoming is not None and outgoing is not None:
            tangent = incoming + outgoing
            tangents.append(tangent.normalized() if tangent.length_squared > 1e-12 else outgoing)
        else:
            tangents.append(outgoing if incoming is None else incoming)

    first = tangents[0]
    axis = Vector((1, 0, 0)) if abs(first.x) < 0.999 else Vector((0, 1, 0))
    normals = [(axis - first * axis.dot(first)).normalized()]
    for a, b in zip(tangents, tangents[1:]):
        normals.append(a.rotation_difference(b) @ normals[-1])

    twist = 0
    if closed:
        transported = tangents[-1].rotation_difference(first) @ normals[-1]
        twist = math.atan2(first.dot(transported.cross(normals[0])), transported.dot(normals[0]))

    vertices, rings = [], []
    for i, (point, tangent, normal) in enumerate(zip(path, tangents, normals)):
        if closed:
            normal = Quaternion(tangent, twist * i / len(path)) @ normal
        binormal = tangent.cross(normal)
        radius = radii[0 if len(radii) == 1 else i]
        rings.append(list(range(len(vertices), len(vertices) + len(section))))
        vertices.extend(point + radius * (x * normal + y * binormal) for x, y in section)
    return vertices, _ring_faces(rings, closed, cap=True)


@contextmanager
def _editable_mesh():
    bm = bmesh.new()
    try:
        yield bm
    finally:
        bm.free()


def _mesh(name, geometry):
    kind = geometry["kind"]
    mesh = bpy.data.meshes.new(name)
    if kind in {"box", "ellipsoid"}:
        with _editable_mesh() as bm:
            scale = Matrix.Diagonal(Vector((*geometry["size"], 1)))
            if kind == "box":
                bmesh.ops.create_cube(bm, size=1, matrix=scale)
            else:
                bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=0.5, matrix=scale)
            bm.to_mesh(mesh)
        return mesh

    if kind == "cylinder":
        with _editable_mesh() as bm:
            bmesh.ops.create_cone(
                bm, cap_ends=True, cap_tris=False, segments=geometry.get("segments", 96),
                radius1=geometry["radius"], radius2=geometry["radius"], depth=geometry["depth"],
            )
            bm.to_mesh(mesh)
        return mesh

    if kind == "lathe":
        vertices, faces = _lathe(geometry)
    elif kind == "contour":
        vertices, faces = _contour(geometry)
    elif kind == "sweep":
        vertices, faces = _sweep(geometry)
    elif kind == "loft":
        vertices, rings = [], []
        for ring in geometry["rings"]:
            rings.append(list(range(len(vertices), len(vertices) + len(ring))))
            vertices.extend(ring)
        faces = _ring_faces(rings, cap=geometry.get("cap", True))
    else:
        vertices, faces = geometry["vertices"], geometry["faces"]
    mesh.from_pydata(vertices, [], faces)
    mesh.validate(verbose=False)
    if kind != "mesh":
        with _editable_mesh() as bm:
            bm.from_mesh(mesh)
            bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
            bm.to_mesh(mesh)
    mesh.update()
    return mesh


def _object(name, geometry):
    if geometry["kind"] == "text":
        data = bpy.data.curves.new(name, "FONT")
        data.body = geometry["text"]
        data.size = geometry["size"]
        data.align_x = "CENTER"
        data.align_y = "CENTER"
        data.extrude = geometry.get("extrusion", 0)
        data.bevel_depth = geometry.get("bevel", 0)
        data.bevel_resolution = 4
    else:
        data = _mesh(name, geometry)
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def _cutout(obj, cut, world_matrix):
    tool = _object("Cutout", cut["geometry"])
    tool.matrix_world = world_matrix @ _transform(cut)
    modifier = obj.modifiers.new("Cutout", "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.solver = "EXACT"
    modifier.object = tool
    tool_mesh = tool.data
    try:
        depsgraph = bpy.context.evaluated_depsgraph_get()
        depsgraph.update()
        result = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph), depsgraph=depsgraph)
        original = obj.data
        obj.modifiers.clear()
        obj.data = result
        if not original.users:
            bpy.data.meshes.remove(original)
    finally:
        bpy.data.objects.remove(tool, do_unlink=True)
        bpy.data.meshes.remove(tool_mesh)


def build_asset(asset: dict) -> dict[str, list[bpy.types.Object]]:
    """Return unparented world-space objects for each stable part ID."""
    result = {}
    for part in asset["parts"]:
        material = _material(part)
        objects = result[part["id"]] = []
        for shape in part["shapes"]:
            geometry = shape["geometry"]
            kind = geometry["kind"]
            for instance in shape.get("instances", [{}]):
                obj = _object(part["name"], geometry)
                world_matrix = _transform(instance) @ _transform(shape)
                obj.matrix_world = world_matrix
                obj["part_id"] = part["id"]
                objects.append(obj)
                if kind == "text":
                    obj.data.materials.append(material)
                    continue
                if shape.get("subdivision"):
                    modifier = obj.modifiers.new("Subdivision", "SUBSURF")
                    modifier.levels = modifier.render_levels = shape["subdivision"]
                for cut in shape.get("cutouts", []):
                    _cutout(obj, cut, world_matrix)
                obj.data.materials.append(material)
                smooth = shape.get("smooth", kind in {"ellipsoid", "lathe", "contour", "loft", "sweep", "cylinder"})
                for polygon in obj.data.polygons:
                    cylinder_cap = kind == "cylinder" and abs(polygon.normal.z) >= 0.999
                    end_cap = kind in {"loft", "sweep", "contour"} and len(polygon.vertices) > 4
                    polygon.use_smooth = smooth and not cylinder_cap and not end_cap
                if bevel := shape.get("bevel"):
                    modifier = obj.modifiers.new("Edge bevel", "BEVEL")
                    modifier.width = bevel["width"]
                    modifier.segments = bevel.get("segments", 4)
                    modifier.limit_method = "ANGLE"
                    modifier.angle_limit = bevel.get("angle", math.radians(30))
                    modifier.harden_normals = True
    return result
