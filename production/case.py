"""Blender 4.3 procedural watch case, crown, lugs, and integrated graphite bracelet.

Coordinate contract:
- Dial (provided separately by Sol) has radius 1.0 centered at origin (0, 0) in XY,
  with its surface at z = 0.0. +Y is 12 o'clock, +X is 3 o'clock, +Z faces camera.
- Layered lathed bezel inner radius = 0.985, top surface z = 0.11.
- No crystal glass, no dial, no scene clearing, no UI operations.
"""

from __future__ import annotations

import math
import bpy
import bmesh
from mathutils import Matrix, Vector


# ---------------------------------------------------------------------------
# Helpers: collections, modifiers, bmesh builders
# ---------------------------------------------------------------------------

def _get_or_create_collection(name: str, parent=None):
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        target = parent if parent is not None else bpy.context.scene.collection
        target.children.link(col)
    return col


def _link_object(obj, collection):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    collection.objects.link(obj)


def _finalize_mesh(
    name: str,
    bm: bmesh.types.BMesh,
    material,
    collection,
    parent=None,
    smooth: bool = True,
    split_angle_deg: float | None = 36.0,
):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if smooth:
        for f in bm.faces:
            f.smooth = True

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if material is not None:
        mesh.materials.append(material)

    obj = bpy.data.objects.new(name, mesh)
    _link_object(obj, collection)
    if parent is not None:
        obj.parent = parent

    if split_angle_deg is not None:
        mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
        mod.use_edge_angle = True
        mod.split_angle = math.radians(split_angle_deg)
        mod.use_edge_sharp = True

    return obj


def _build_lathe(
    profile_rz: list[tuple[float, float]],
    segments: int = 128,
    closed_profile: bool = True,
    axis: str = "Z",
    center_offset: Vector | None = None,
) -> bmesh.types.BMesh:
    """Revolve a list of (radius, axial_coord) points around Z or X axis."""
    bm = bmesh.new()
    rings = []
    n_pts = len(profile_rz)
    offset = center_offset if center_offset is not None else Vector((0.0, 0.0, 0.0))

    for i in range(segments):
        ang = (2.0 * math.pi * i) / segments
        ca = math.cos(ang)
        sa = math.sin(ang)
        ring = []
        for r, h in profile_rz:
            if axis == "Z":
                p = Vector((r * ca, r * sa, h)) + offset
            else:  # X axis
                p = Vector((h, r * ca, r * sa)) + offset
            ring.append(bm.verts.new(p))
        rings.append(ring)

    bm.verts.ensure_lookup_table()
    j_max = n_pts if closed_profile else n_pts - 1
    for i in range(segments):
        i_next = (i + 1) % segments
        r0 = rings[i]
        r1 = rings[i_next]
        for j in range(j_max):
            j_next = (j + 1) % n_pts
            v0, v1, v2, v3 = r0[j], r1[j], r1[j_next], r0[j_next]
            if (v0.co - v1.co).length < 1e-7 and (v2.co - v3.co).length < 1e-7:
                continue
            try:
                bm.faces.new((v0, v1, v2, v3))
            except ValueError:
                pass

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    return bm


def _add_chamfered_box(
    bm: bmesh.types.BMesh,
    center: Vector,
    size: tuple[float, float, float],
    bevel_width: float = 0.008,
    bevel_segments: int = 2,
    matrix: Matrix | None = None,
    uv_layer=None,
    uv_scale: float = 1.0,
):
    """Create a beveled box inside bm, transform it, and optionally assign local UVs."""
    sx, sy, sz = size
    scale_mat = Matrix.Diagonal((sx, sy, sz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=scale_mat)
    verts = ret["verts"]
    vert_set = set(verts)
    edges = [e for e in bm.edges if e.verts[0] in vert_set and e.verts[1] in vert_set]

    if bevel_width > 0.0:
        b_ret = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel_width,
            offset_type="OFFSET",
            segments=bevel_segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        all_verts = {v for v in verts if v.is_valid}
        all_verts.update(b_ret.get("verts", []))
        faces = [f for f in bm.faces if all(v in all_verts for v in f.verts)]
    else:
        all_verts = vert_set
        faces = [f for f in bm.faces if all(v in all_verts for v in f.verts)]

    if uv_layer is not None:
        for f in faces:
            n = f.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in f.loops:
                co = loop.vert.co
                if az >= ax and az >= ay:
                    u, v = co.x * uv_scale, co.y * uv_scale
                elif ay >= ax:
                    u, v = co.x * uv_scale, co.z * uv_scale
                else:
                    u, v = co.z * uv_scale, co.y * uv_scale
                loop[uv_layer].uv = (u, v)

    xform = Matrix.Translation(center)
    if matrix is not None:
        xform = matrix @ xform
    bmesh.ops.transform(bm, matrix=xform, verts=list(all_verts))
    return list(all_verts)


def _add_prism_beveled(
    bm: bmesh.types.BMesh,
    bottom_loop: list[Vector],
    top_loop: list[Vector],
    bevel_width: float = 0.008,
    bevel_segments: int = 2,
    uv_layer=None,
    uv_scale: float = 1.0,
):
    """Build a closed lofted prism between matching bottom and top vertex loops."""
    n = len(bottom_loop)
    bv = [bm.verts.new(p) for p in bottom_loop]
    tv = [bm.verts.new(p) for p in top_loop]
    all_verts = set(bv + tv)

    bm.faces.new(list(reversed(bv)))
    bm.faces.new(tv)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bv[i], bv[j], tv[j], tv[i]))

    bmesh.ops.recalc_face_normals(
        bm,
        faces=[f for f in bm.faces if all(v in all_verts for v in f.verts)],
    )

    if bevel_width > 0.0:
        edges = [e for e in bm.edges if e.verts[0] in all_verts and e.verts[1] in all_verts]
        b_ret = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel_width,
            offset_type="OFFSET",
            segments=bevel_segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        all_verts.update(b_ret.get("verts", []))

    faces = [f for f in bm.faces if all(v in all_verts for v in f.verts)]
    if uv_layer is not None:
        for f in faces:
            for loop in f.loops:
                co = loop.vert.co
                loop[uv_layer].uv = (co.x * uv_scale, co.y * uv_scale)
    return list(all_verts)


# ---------------------------------------------------------------------------
# Materials (Blender 4.3 Principled BSDF compatible)
# ---------------------------------------------------------------------------

def _get_or_create_metal_material(
    name: str,
    base_color: tuple[float, float, float, float],
    metallic: float,
    rough_min: float,
    rough_max: float,
    anisotropic: float = 0.0,
    brush_scale: tuple[float, float, float] = (80.0, 2.5, 2.5),
    bump_strength: float = 0.025,
    coat_weight: float = 0.0,
    use_uv: bool = False,
):
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (620, 0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (280, 0)
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["IOR"].default_value = 1.5
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.55
    if "Anisotropic" in bsdf.inputs:
        bsdf.inputs["Anisotropic"].default_value = anisotropic
    if "Coat Weight" in bsdf.inputs and coat_weight > 0.0:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = 0.06

    if rough_max - rough_min > 1e-4 or bump_strength > 0.0:
        tex_coord = nt.nodes.new("ShaderNodeTexCoord")
        tex_coord.location = (-720, -60)

        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.location = (-520, -60)
        mapping.inputs["Scale"].default_value = brush_scale

        coord_out = tex_coord.outputs["UV"] if use_uv else tex_coord.outputs["Object"]
        nt.links.new(coord_out, mapping.inputs["Vector"])

        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.location = (-300, -60)
        noise.inputs["Scale"].default_value = 4.5
        noise.inputs["Detail"].default_value = 6.0
        noise.inputs["Roughness"].default_value = 0.62

        nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])

        map_range = nt.nodes.new("ShaderNodeMapRange")
        map_range.location = (-40, 20)
        map_range.inputs["From Min"].default_value = 0.25
        map_range.inputs["From Max"].default_value = 0.75
        map_range.inputs["To Min"].default_value = rough_min
        map_range.inputs["To Max"].default_value = rough_max

        nt.links.new(noise.outputs["Fac"], map_range.inputs["Value"])
        nt.links.new(map_range.outputs["Result"], bsdf.inputs["Roughness"])

        if bump_strength > 0.0:
            bump = nt.nodes.new("ShaderNodeBump")
            bump.location = (20, -180)
            bump.inputs["Strength"].default_value = bump_strength
            bump.inputs["Distance"].default_value = 0.002
            nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
            nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    else:
        bsdf.inputs["Roughness"].default_value = rough_min

    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def _build_materials() -> dict[str, bpy.types.Material]:
    return {
        "ti_brushed": _get_or_create_metal_material(
            "Case_Titanium_Brushed",
            base_color=(0.66, 0.68, 0.71, 1.0),
            metallic=1.0,
            rough_min=0.16,
            rough_max=0.25,
            anisotropic=0.58,
            brush_scale=(65.0, 2.8, 12.0),
            bump_strength=0.022,
        ),
        "ti_polished": _get_or_create_metal_material(
            "Case_Titanium_Polished",
            base_color=(0.79, 0.81, 0.84, 1.0),
            metallic=1.0,
            rough_min=0.045,
            rough_max=0.075,
            anisotropic=0.15,
            brush_scale=(24.0, 24.0, 24.0),
            bump_strength=0.004,
            coat_weight=0.18,
        ),
        "gold_trim": _get_or_create_metal_material(
            "Case_Champagne_Gold",
            base_color=(0.86, 0.73, 0.50, 1.0),
            metallic=1.0,
            rough_min=0.065,
            rough_max=0.115,
            anisotropic=0.22,
            brush_scale=(42.0, 42.0, 14.0),
            bump_strength=0.008,
            coat_weight=0.15,
        ),
        "graphite_brushed": _get_or_create_metal_material(
            "Bracelet_Graphite_Brushed",
            base_color=(0.135, 0.145, 0.165, 1.0),
            metallic=0.94,
            rough_min=0.21,
            rough_max=0.31,
            anisotropic=0.56,
            brush_scale=(95.0, 3.2, 3.2),
            bump_strength=0.028,
            use_uv=True,
        ),
        "graphite_polished": _get_or_create_metal_material(
            "Bracelet_Graphite_Polished",
            base_color=(0.20, 0.215, 0.24, 1.0),
            metallic=0.97,
            rough_min=0.06,
            rough_max=0.105,
            anisotropic=0.18,
            brush_scale=(35.0, 35.0, 35.0),
            bump_strength=0.006,
            coat_weight=0.22,
            use_uv=True,
        ),
        "recess": _get_or_create_metal_material(
            "Case_Recess_Dark",
            base_color=(0.055, 0.06, 0.07, 1.0),
            metallic=0.88,
            rough_min=0.32,
            rough_max=0.40,
            anisotropic=0.0,
            bump_strength=0.015,
        ),
    }


# ---------------------------------------------------------------------------
# Case components
# ---------------------------------------------------------------------------

def _build_bezel_and_case(root, col, mats: dict) -> list:
    created = []
    segs = 128

    # 1. Inner polished rehaut / dial wall (inner radius strictly 0.985)
    rehaut_prof = [
        (0.985, -0.022),
        (0.985, 0.050),
        (0.990, 0.055),
        (1.012, 0.055),
        (1.018, -0.022),
    ]
    bm = _build_lathe(rehaut_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_Rehaut", bm, mats["ti_polished"], col, root, split_angle_deg=35.0)
    )

    # 2. Warm champagne gold inner tension/chapter accent ring (inner radius 0.985)
    inner_gold_prof = [
        (0.985, 0.055),
        (0.985, 0.068),
        (0.990, 0.075),
        (1.008, 0.075),
        (1.012, 0.066),
        (1.008, 0.055),
    ]
    bm = _build_lathe(inner_gold_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_InnerGoldRing", bm, mats["gold_trim"], col, root, split_angle_deg=32.0)
    )

    # 3. Layered lathed polished beveled bezel (inner radius 0.985 at lip, top z=0.11)
    bezel_prof = [
        (0.985, 0.075),
        (0.985, 0.089),
        (0.992, 0.105),
        (0.999, 0.110),   # Exact inner top crown
        (1.056, 0.110),   # Exact top flat ring (z = 0.11)
        (1.066, 0.107),   # Outer top break bevel
        (1.124, 0.068),   # Broad mirror-polished slope
        (1.132, 0.060),
        (1.132, 0.038),   # Crisp outer step wall
        (1.126, 0.031),
        (1.010, 0.031),
        (1.008, 0.075),
    ]
    bm = _build_lathe(bezel_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_Bezel_Polished", bm, mats["ti_polished"], col, root, split_angle_deg=30.0)
    )

    # 4. Mid-bezel brushed silver/titanium subtle inset tier for layered look
    bezel_tier_prof = [
        (1.116, 0.033),
        (1.140, 0.033),
        (1.145, 0.028),
        (1.145, 0.017),
        (1.139, 0.012),
        (1.116, 0.012),
    ]
    bm = _build_lathe(bezel_tier_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_Bezel_MidTier", bm, mats["ti_brushed"], col, root, split_angle_deg=32.0)
    )

    # 5. Warm champagne gold outer bezel trim ring (glints from (1,-3,5))
    bezel_gold_prof = [
        (1.118, 0.013),
        (1.148, 0.013),
        (1.156, 0.006),
        (1.156, -0.006),
        (1.148, -0.014),
        (1.118, -0.014),
    ]
    bm = _build_lathe(bezel_gold_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_Bezel_GoldTrim", bm, mats["gold_trim"], col, root, split_angle_deg=28.0)
    )

    # 6. Thin dark shadow groove below bezel gold ring
    groove_prof = [
        (1.105, -0.013),
        (1.134, -0.013),
        (1.134, -0.026),
        (1.105, -0.026),
    ]
    bm = _build_lathe(groove_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_Bezel_Groove", bm, mats["recess"], col, root, split_angle_deg=35.0)
    )

    # 7. Main machined titanium mid-case (solid under-dial floor to prevent leaks)
    midcase_prof = [
        (0.0, -0.024),    # Solid floor beneath Sol's dial (safe below z=0)
        (1.015, -0.024),
        (1.130, -0.024),
        (1.164, -0.044),  # Upper chamfer shoulder
        (1.178, -0.068),
        (1.186, -0.118),  # Barrel peak
        (1.182, -0.172),
        (1.164, -0.220),
        (1.112, -0.272),  # Lower bevel
        (1.050, -0.295),
        (0.0, -0.295),
    ]
    bm = _build_lathe(midcase_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_MidBody", bm, mats["ti_brushed"], col, root, split_angle_deg=34.0)
    )

    # 8. Polished upper mid-case chamfer highlight band
    chamfer_prof = [
        (1.136, -0.024),
        (1.169, -0.043),
        (1.175, -0.056),
        (1.170, -0.058),
        (1.132, -0.029),
    ]
    bm = _build_lathe(chamfer_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_ShoulderBevel", bm, mats["ti_polished"], col, root, split_angle_deg=35.0)
    )

    # 9. Sculpted caseback with subtle gold perimeter accent ring
    back_prof = [
        (0.0, -0.290),
        (1.068, -0.290),
        (1.045, -0.312),
        (0.992, -0.338),
        (0.920, -0.348),
        (0.0, -0.348),
    ]
    bm = _build_lathe(back_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_Back", bm, mats["ti_polished"], col, root, split_angle_deg=35.0)
    )

    back_gold_prof = [
        (0.955, -0.334),
        (1.008, -0.334),
        (1.012, -0.342),
        (0.952, -0.342),
    ]
    bm = _build_lathe(back_gold_prof, segments=segs, closed_profile=True)
    created.append(
        _finalize_mesh("Case_Back_GoldRing", bm, mats["gold_trim"], col, root, split_angle_deg=32.0)
    )

    return created


def _build_crown_and_guards(root, col, mats: dict) -> list:
    created = []
    cz = -0.125

    # Sleek tapered twin crown guards flanking +X
    bm_guards = bmesh.new()
    for sign in (1.0, -1.0):
        b_pts = [
            Vector((1.09, sign * 0.165, cz - 0.115)),
            Vector((1.24, sign * 0.165, cz - 0.088)),
            Vector((1.305, sign * 0.188, cz - 0.055)),
            Vector((1.270, sign * 0.275, cz - 0.068)),
            Vector((1.10, sign * 0.345, cz - 0.105)),
        ]
        t_pts = [
            Vector((1.09, sign * 0.165, cz + 0.092)),
            Vector((1.24, sign * 0.165, cz + 0.068)),
            Vector((1.305, sign * 0.188, cz + 0.044)),
            Vector((1.270, sign * 0.275, cz + 0.052)),
            Vector((1.10, sign * 0.345, cz + 0.086)),
        ]
        _add_prism_beveled(bm_guards, b_pts, t_pts, bevel_width=0.012, bevel_segments=2)
    created.append(
        _finalize_mesh("Case_CrownGuards", bm_guards, mats["ti_brushed"], col, root, split_angle_deg=38.0)
    )

    # Crown tube (recessed dark metal + champagne gold collar)
    tube_prof = [
        (0.060, 1.135),
        (0.088, 1.135),
        (0.088, 1.225),
        (0.060, 1.225),
    ]
    bm_tube = _build_lathe(tube_prof, segments=48, axis="X", center_offset=Vector((0.0, 0.0, cz)))
    created.append(
        _finalize_mesh("Case_CrownTube", bm_tube, mats["recess"], col, root, split_angle_deg=38.0)
    )

    collar_prof = [
        (0.088, 1.198),
        (0.112, 1.198),
        (0.118, 1.206),
        (0.118, 1.224),
        (0.112, 1.230),
        (0.088, 1.230),
    ]
    bm_collar = _build_lathe(collar_prof, segments=64, axis="X", center_offset=Vector((0.0, 0.0, cz)))
    created.append(
        _finalize_mesh("Case_CrownCollar_Gold", bm_collar, mats["gold_trim"], col, root, split_angle_deg=35.0)
    )

    # Knurled crown body (32 precision beveled flutes)
    bm_crown = bmesh.new()
    n_teeth = 32
    pts_per_tooth = 4  # valley_a, ridge_a, ridge_b, valley_b
    ang_seg = n_teeth * pts_per_tooth
    x_stations = [
        (1.224, 0.84),  # inner taper
        (1.242, 0.96),
        (1.252, 1.00),  # knurl start
        (1.388, 1.00),  # knurl end
        (1.404, 0.94),
        (1.418, 0.84),  # outer shoulder
    ]
    r_valley = 0.130
    r_ridge = 0.151

    rings = []
    for x_pos, r_fac in x_stations:
        ring = []
        for i in range(ang_seg):
            ang = (2.0 * math.pi * i) / ang_seg
            phase = i % pts_per_tooth
            if 1 <= phase <= 2:
                r = r_ridge * r_fac
            else:
                r = r_valley * r_fac
            # Slight angular shift to give flat ridge tops & narrow valleys
            tooth_idx = i // pts_per_tooth
            base_ang = (2.0 * math.pi * tooth_idx) / n_teeth
            step = (2.0 * math.pi) / n_teeth
            offsets = (0.0, 0.22, 0.56, 0.78)
            ang = base_ang + step * offsets[phase]
            ring.append(bm_crown.verts.new(Vector((x_pos, r * math.cos(ang), cz + r * math.sin(ang)))))
        rings.append(ring)

    for s in range(len(rings) - 1):
        r0, r1 = rings[s], rings[s + 1]
        for i in range(ang_seg):
            j = (i + 1) % ang_seg
            bm_crown.faces.new((r0[i], r0[j], r1[j], r1[i]))

    # Close inner and outer caps
    v_in = bm_crown.verts.new(Vector((1.224, 0.0, cz)))
    v_out = bm_crown.verts.new(Vector((1.418, 0.0, cz)))
    for i in range(ang_seg):
        j = (i + 1) % ang_seg
        bm_crown.faces.new((rings[0][j], rings[0][i], v_in))
        bm_crown.faces.new((rings[-1][i], rings[-1][j], v_out))

    created.append(
        _finalize_mesh("Case_Crown_Knurled", bm_crown, mats["ti_polished"], col, root, split_angle_deg=36.0)
    )

    # Warm champagne gold crown end-cap ring & raised emblem disc
    cap_prof = [
        (0.0, 1.415),
        (0.118, 1.415),
        (0.128, 1.425),
        (0.128, 1.436),
        (0.116, 1.444),
        (0.094, 1.444),
        (0.088, 1.436),
        (0.036, 1.436),
        (0.030, 1.446),
        (0.0, 1.446),
    ]
    bm_cap = _build_lathe(cap_prof, segments=64, axis="X", center_offset=Vector((0.0, 0.0, cz)))
    created.append(
        _finalize_mesh("Case_Crown_GoldCap", bm_cap, mats["gold_trim"], col, root, split_angle_deg=34.0)
    )

    return created


def _build_lugs(root, col, mats: dict) -> list:
    """Build twin sculpted integrated lugs on +Y (12 o'clock) and -Y (6 o'clock)."""
    created = []
    bm_lugs = bmesh.new()
    bm_trim = bmesh.new()

    # Cross-section stations from mid-case junction out to lug tip
    # (y_dist, x_inner, x_outer, z_bottom, z_top)
    stations = [
        (0.955, 0.405, 0.720, -0.268, -0.018),
        (1.060, 0.405, 0.695, -0.262, -0.018),
        (1.160, 0.405, 0.658, -0.246, -0.020),
        (1.275, 0.402, 0.618, -0.232, -0.046),
        (1.390, 0.398, 0.576, -0.224, -0.098),
        (1.485, 0.395, 0.538, -0.222, -0.158),
    ]

    for y_sign in (1.0, -1.0):
        for x_sign in (1.0, -1.0):
            rings = []
            for y_d, xi, xo, zb, zt in stations:
                y = y_sign * y_d
                # Subtle outer chamfer corner profile (6-point cross-section)
                c = 0.022
                pts = [
                    Vector((x_sign * xi, y, zb)),
                    Vector((x_sign * (xo - c * 0.6), y, zb)),
                    Vector((x_sign * xo, y, zb + c * 0.7)),
                    Vector((x_sign * xo, y, zt - c * 1.1)),
                    Vector((x_sign * (xo - c * 1.4), y, zt)),
                    Vector((x_sign * xi, y, zt)),
                ]
                rings.append([bm_lugs.verts.new(p) for p in pts])

            m = len(rings[0])
            for i in range(len(rings) - 1):
                r0, r1 = rings[i], rings[i + 1]
                for j in range(m):
                    k = (j + 1) % m
                    bm_lugs.faces.new((r0[j], r0[k], r1[k], r1[j]))
            bm_lugs.faces.new(rings[0])
            bm_lugs.faces.new(list(reversed(rings[-1])))

            # Small recessed champagne gold spring-bar / screw pin cap on outer lug flank
            pin_y = y_sign * 1.315
            pin_z = -0.145
            pin_x = x_sign * 0.602
            pin_rot = Matrix.Rotation(math.pi * 0.5, 4, "Y")
            b_ret = bmesh.ops.create_cone(
                bm_trim,
                cap_ends=True,
                cap_tris=False,
                segments=24,
                radius1=0.028,
                radius2=0.024,
                depth=0.024,
                matrix=Matrix.Translation((pin_x, pin_y, pin_z)) @ pin_rot,
            )
            del b_ret

    # Recalculate normals before bevel so all mirrored lugs bevel consistently
    bmesh.ops.recalc_face_normals(bm_lugs, faces=bm_lugs.faces)
    bmesh.ops.bevel(
        bm_lugs,
        geom=list(bm_lugs.edges),
        offset=0.008,
        offset_type="OFFSET",
        segments=2,
        profile=0.5,
        affect="EDGES",
        clamp_overlap=True,
    )

    created.append(
        _finalize_mesh("Case_Lugs", bm_lugs, mats["ti_brushed"], col, root, split_angle_deg=34.0)
    )
    created.append(
        _finalize_mesh("Case_Lug_GoldPins", bm_trim, mats["gold_trim"], col, root, split_angle_deg=36.0)
    )

    return created


def _build_integrated_bracelet(root, col, mats: dict) -> list:
    """Build dark graphite integrated segmented 3-link bracelet along +-Y curling to -Z."""
    created = []

    bm_outer = bmesh.new()
    bm_center = bmesh.new()
    bm_gold = bmesh.new()
    bm_pins = bmesh.new()

    uv_outer = bm_outer.loops.layers.uv.new("UVMap")
    uv_center = bm_center.loops.layers.uv.new("UVMap")

    # Link step definitions along each half of the bracelet (12 articulated links per side)
    # (pitch_deg downward from +/-Y toward -Z, link_length, half_width, thickness)
    link_specs = [
        (10.0, 0.275, 0.390, 0.106),  # Integrated end-link seated between lugs
        (21.0, 0.238, 0.382, 0.100),
        (32.5, 0.234, 0.373, 0.096),
        (44.5, 0.230, 0.364, 0.094),
        (56.5, 0.226, 0.354, 0.092),
        (69.0, 0.222, 0.345, 0.090),
        (81.5, 0.218, 0.336, 0.088),
        (94.0, 0.216, 0.328, 0.086),
        (106.5, 0.214, 0.320, 0.085),
        (119.0, 0.214, 0.312, 0.084),
        (131.5, 0.214, 0.306, 0.083),
        (144.0, 0.214, 0.300, 0.082),
    ]

    link_gap = 0.014

    for y_sign in (1.0, -1.0):
        # Start anchor centered right inside the sculpted lug recess
        cur_y = 1.130
        cur_z = -0.102

        for idx, (pitch_deg, length, half_w, thick) in enumerate(link_specs):
            rad = math.radians(pitch_deg)
            # Tangent moving outward along +Y and curling down toward -Z
            t_vec = Vector((0.0, math.cos(rad), -math.sin(rad)))
            # Outward face normal (points toward +Z when flat, outward along arc as it curls)
            n_vec = Vector((0.0, math.sin(rad), math.cos(rad)))

            eff_len = length - link_gap
            mid_y = cur_y + t_vec.y * (length * 0.5)
            mid_z = cur_z + t_vec.z * (length * 0.5)

            # Local frame: +Y always points outward along the bracelet curve, +Z outward normal
            world_mid = Vector((0.0, y_sign * mid_y, mid_z))
            local_y = Vector((0.0, y_sign * t_vec.y, t_vec.z)).normalized()
            local_z = Vector((0.0, y_sign * n_vec.y, n_vec.z)).normalized()
            # X = Y x Z guarantees right-handed orthonormal frame (det = +1)
            local_x = local_y.cross(local_z).normalized()

            frame = Matrix((
                (local_x.x, local_y.x, local_z.x, world_mid.x),
                (local_x.y, local_y.y, local_z.y, world_mid.y),
                (local_x.z, local_y.z, local_z.z, world_mid.z),
                (0.0, 0.0, 0.0, 1.0),
            ))

            # 3-piece link widths: outer | gold fillet | center polished | gold fillet | outer
            center_w = half_w * 0.72
            gold_w = 0.014
            inner_gap = 0.004
            outer_w = half_w - (center_w * 0.5) - gold_w - inner_gap
            outer_cx = (center_w * 0.5) + gold_w + inner_gap + (outer_w * 0.5)
            gold_cx = (center_w * 0.5) + (gold_w * 0.5)

            # End-link extends slightly inward inside the lug pocket to hug round case
            outer_len = eff_len + (0.045 if idx == 0 else 0.0)
            outer_y_shift = -0.022 if idx == 0 else 0.0

            # Outer brushed dark graphite link flanks
            for x_side in (-1.0, 1.0):
                _add_chamfered_box(
                    bm_outer,
                    center=Vector((x_side * outer_cx, outer_y_shift if idx == 0 else 0.0, 0.0)),
                    size=(outer_w, outer_len, thick),
                    bevel_width=0.011,
                    bevel_segments=2,
                    matrix=frame,
                    uv_layer=uv_outer,
                    uv_scale=1.5,
                )

            # Central polished dark graphite spine link (slightly proud for sculptural depth)
            center_len = eff_len * (0.98 if idx == 0 else 0.94)
            _add_chamfered_box(
                bm_center,
                center=Vector((0.0, 0.0, 0.007)),
                size=(center_w, center_len, thick * 1.04),
                bevel_width=0.010,
                bevel_segments=2,
                matrix=frame,
                uv_layer=uv_center,
                uv_scale=1.5,
            )

            # Warm champagne gold flanking micro-trim rails along center spine
            for x_side in (-1.0, 1.0):
                _add_chamfered_box(
                    bm_gold,
                    center=Vector((x_side * gold_cx, 0.0, 0.004)),
                    size=(gold_w, center_len * 0.96, thick * 0.96),
                    bevel_width=0.003,
                    bevel_segments=1,
                    matrix=frame,
                )

            # Dark graphite inter-link hinge bar hidden neatly in gap (eliminates see-through)
            if idx < len(link_specs) - 1:
                pin_rot = frame @ Matrix.Translation((0.0, (length * 0.5), 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
                bmesh.ops.create_cone(
                    bm_pins,
                    cap_ends=True,
                    cap_tris=False,
                    segments=14,
                    radius1=thick * 0.28,
                    radius2=thick * 0.28,
                    depth=half_w * 1.88,
                    matrix=pin_rot,
                )

            # Side screw pin heads (subtle dark polished accent dots)
            if idx >= 1:
                for x_side in (-1.0, 1.0):
                    screw_mat = (
                        frame
                        @ Matrix.Translation((x_side * (half_w - 0.002), 0.0, 0.0))
                        @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
                    )
                    bmesh.ops.create_cone(
                        bm_pins,
                        cap_ends=True,
                        cap_tris=False,
                        segments=12,
                        radius1=0.016,
                        radius2=0.016,
                        depth=0.010,
                        matrix=screw_mat,
                    )

            cur_y += t_vec.y * length
            cur_z += t_vec.z * length

    created.append(
        _finalize_mesh(
            "Bracelet_OuterLinks",
            bm_outer,
            mats["graphite_brushed"],
            col,
            root,
            split_angle_deg=34.0,
        )
    )
    created.append(
        _finalize_mesh(
            "Bracelet_CenterLinks",
            bm_center,
            mats["graphite_polished"],
            col,
            root,
            split_angle_deg=32.0,
        )
    )
    created.append(
        _finalize_mesh(
            "Bracelet_GoldAccents",
            bm_gold,
            mats["gold_trim"],
            col,
            root,
            split_angle_deg=30.0,
        )
    )
    created.append(
        _finalize_mesh(
            "Bracelet_Pins",
            bm_pins,
            mats["recess"],
            col,
            root,
            split_angle_deg=38.0,
        )
    )

    return created


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------

def build_case(collection=None):
    """Build the watch case, champagne trim, knurled crown, lugs, and graphite bracelet.

    Does not clear the scene, does not create a dial or crystal glass.
    Returns a dict containing the root empty, collection, and created objects.
    """
    col = collection if collection is not None else _get_or_create_collection("Watch_Case")

    root = bpy.data.objects.get("Watch_Case_Root")
    if root is None:
        root = bpy.data.objects.new("Watch_Case_Root", None)
        root.empty_display_type = "PLAIN_AXES"
        root.empty_display_size = 0.25
        _link_object(root, col)
    root.location = (0.0, 0.0, 0.0)
    root.rotation_euler = (0.0, 0.0, 0.0)
    root.scale = (1.0, 1.0, 1.0)

    mats = _build_materials()
    objects = []
    objects.extend(_build_bezel_and_case(root, col, mats))
    objects.extend(_build_crown_and_guards(root, col, mats))
    objects.extend(_build_lugs(root, col, mats))
    objects.extend(_build_integrated_bracelet(root, col, mats))

    return {
        "collection": col,
        "root": root,
        "objects": objects,
    }
