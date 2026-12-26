"""Procedural ORSON dial for Blender 4.3. Dimensions are in dial radii."""

from math import cos, pi, radians, sin

import bpy


def build_dial():
    """Link the dial assembly and return its collection."""
    collection = bpy.data.collections.new("ORSON | Emerald dial")
    bpy.context.scene.collection.children.link(collection)

    def group(name):
        child = bpy.data.collections.new(name)
        collection.children.link(child)
        return child

    face = group("01 | Dial blank and chapter ring")
    markers = group("02 | Applied gold indices")
    printing = group("03 | Minute graduations and signature")
    hands = group("04 | Sword hands and pinion")

    def material(name, color, metal, roughness):
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = (*color, 1)
        mat.use_nodes = True
        shader = mat.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value = (*color, 1)
        shader.inputs["Metallic"].default_value = metal
        shader.inputs["Roughness"].default_value = roughness
        return mat

    gold = material("ORSON | Polished champagne gold", (.72, .47, .21), .93, .19)
    satin = material("ORSON | Satin champagne gold", (.60, .37, .16), .86, .32)
    ink = material("ORSON | Warm ivory transfer", (.78, .72, .54), .23, .37)
    inset = material("ORSON | Jade hand inlay", (.032, .19, .10), .45, .29)
    enamel = material("ORSON | Emerald lacquer over radial brushing",
                       (.015, .13, .065), .73, .30)
    tree = enamel.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Coat Weight"].default_value = .32
    shader.inputs["Coat Roughness"].default_value = .23

    def node(kind, label):
        result = tree.nodes.new(kind)
        result.label = label
        return result

    def connect(source, socket):
        tree.links.new(source, socket)

    def math(operation, source, value=None, label=""):
        result = node("ShaderNodeMath", label)
        result.operation = operation
        connect(source, result.inputs[0])
        if value is not None:
            result.inputs[1].default_value = value
        return result.outputs[0]

    local = node("ShaderNodeTexCoord", "Dial-local coordinates").outputs["Object"]
    planar = node("ShaderNodeVectorMath", "Flatten to dial plane")
    planar.operation = "MULTIPLY"
    connect(local, planar.inputs[0])
    planar.inputs[1].default_value = (1, 1, 0)
    xy = planar.outputs["Vector"]
    direction = node("ShaderNodeVectorMath", "Continuous radial grain")
    direction.operation = "NORMALIZE"
    connect(xy, direction.inputs[0])
    radius = node("ShaderNodeVectorMath", "Distance from pinion")
    radius.operation = "LENGTH"
    connect(xy, radius.inputs[0])
    grain = node("ShaderNodeTexNoise", "Fine hairline brushing")
    connect(direction.outputs["Vector"], grain.inputs["Vector"])
    grain.inputs["Scale"].default_value = 145
    grain.inputs["Detail"].default_value = 1.4

    tint = node("ShaderNodeValToRGB", "Emerald center to deep green rim")
    connect(radius.outputs["Value"], tint.inputs[0])
    ramp = tint.color_ramp
    ramp.elements[0].position = .05
    ramp.elements[0].color = (.021, .19, .083, 1)
    ramp.elements[1].position = 1
    ramp.elements[1].color = (.004, .038, .020, 1)
    ramp.elements.new(.64).color = (.010, .098, .047, 1)
    connect(tint.outputs[0], shader.inputs["Base Color"])
    roughness = node("ShaderNodeMath", "Brushed lacquer roughness")
    roughness.operation = "MULTIPLY_ADD"
    connect(grain.outputs["Fac"], roughness.inputs[0])
    roughness.inputs[1].default_value = .16
    roughness.inputs[2].default_value = .23
    connect(roughness.outputs[0], shader.inputs["Roughness"])

    grooves = math("SINE", math("MULTIPLY", radius.outputs["Value"], 2 * pi * 104),
                   label="Concentric turning marks")
    height = node("ShaderNodeMath", "Blend turned and brushed finishes")
    height.operation = "ADD"
    connect(math("MULTIPLY", grooves, .19), height.inputs[0])
    connect(grain.outputs["Fac"], height.inputs[1])
    bump = node("ShaderNodeBump", "Shallow lacquer relief")
    bump.inputs["Strength"].default_value = .16
    bump.inputs["Distance"].default_value = .00065
    connect(height.outputs[0], bump.inputs["Height"])
    connect(bump.outputs[0], shader.inputs["Normal"])

    def mesh_object(name, parent, vertices, polygons, mat, bevel=0):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(vertices, [], polygons)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        parent.objects.link(obj)
        mesh.materials.append(mat)
        if bevel:
            modifier = obj.modifiers.new("Machined edge bevels", "BEVEL")
            modifier.width = bevel
            modifier.segments = 2
            modifier = obj.modifiers.new("Weighted face normals", "WEIGHTED_NORMAL")
            modifier.keep_sharp = True
        return obj

    def turned(name, parent, profile, mat, segments=96, solid=False):
        vertices = [(r * cos(2 * pi * i / segments), r * sin(2 * pi * i / segments), z)
                    for r, z in profile for i in range(segments)]
        bands = len(profile) - 1 if solid else len(profile)
        polygons = []
        for row in range(bands):
            lower = row * segments
            upper = ((row + 1) % len(profile)) * segments
            for i in range(segments):
                j = (i + 1) % segments
                polygons.append((lower + i, lower + j, upper + j, upper + i))
        if solid:
            polygons += [tuple(reversed(range(segments))),
                         tuple(range(bands * segments, (bands + 1) * segments))]
        obj = mesh_object(name, parent, vertices, polygons, mat)
        for polygon in list(obj.data.polygons)[:bands * segments]:
            polygon.use_smooth = True
        obj.data.set_sharp_from_angle(angle=radians(24))
        return obj

    def plane_xy(x, y, angle):
        return x * cos(angle) + y * sin(angle), y * cos(angle) - x * sin(angle)

    def prisms(name, parent, shapes, mat, bevel=0):
        vertices, polygons = [], []
        for outline, angle, bottom, top in shapes:
            start = len(vertices)
            count = len(outline)
            xy = [plane_xy(x, y, angle) for x, y in outline]
            vertices += [(x, y, z) for z in (bottom, top) for x, y in xy]
            lower = list(range(start, start + count))
            upper = list(range(start + count, start + 2 * count))
            polygons += [tuple(reversed(lower)), tuple(upper)]
            for i in range(count):
                j = (i + 1) % count
                polygons.append((lower[i], lower[j], upper[j], upper[i]))
        return mesh_object(name, parent, vertices, polygons, mat, bevel)

    def rectangle(x, y0, y1, half_width):
        return [(x - half_width, y0), (x + half_width, y0),
                (x + half_width, y1), (x - half_width, y1)]

    turned("Lacquered dial blank", face,
           [(.989, -.040), (1, -.032), (1, -.008), (.992, 0)], enamel, 128, True)
    turned("Recessed outer gold filet", face,
           [(.979, -.002), (.985, -.002), (.984, .002), (.980, .002)], satin, 128)
    turned("Chapter ring inner hairline", face,
           [(.903, -.001), (.905, -.001), (.905, .0007), (.903, .0007)], satin, 128)

    tick_vertices, tick_faces = [], []
    for minute in range(60):
        angle = minute * pi / 30
        major = minute % 5 == 0
        length = .033 if major else .016
        width = .004 if major else .0020
        start = len(tick_vertices)
        tick_vertices += [(*plane_xy(x, y, angle), .0012)
                          for x, y in rectangle(0, .962 - length, .962, width)]
        tick_faces.append(tuple(range(start, start + 4)))
    mesh_object("Sixty ivory minute graduations", printing, tick_vertices, tick_faces, ink)

    mounts, facets = [], []
    for hour in range(12):
        angle = hour * pi / 6
        cardinal = hour % 3 == 0
        heel = .736 if cardinal else .775
        for x in ((-.024, .024) if hour == 0 else (0,)):
            half = .014 if hour == 0 else (.023 if cardinal else .017)
            shoe = [(x - half * .62, heel), (x + half * .62, heel),
                    (x + half, .871), (x + half * .66, .886),
                    (x - half * .66, .886), (x - half, .871)]
            mounts.append((shoe, angle, .001, .023))
            cap = [(x - half * .24, heel + .020), (x + half * .24, heel + .020),
                   (x + half * .47, .865), (x, .877), (x - half * .47, .865)]
            facets.append((cap, angle, .0225, .025))
    prisms("Tapered applied index bodies", markers, mounts, gold, .004)
    prisms("Satin index center facets", markers, facets, satin, .001)

    def lettering(name, body, y, size, spacing, mat, x_scale=1):
        curve = bpy.data.curves.new(name, "FONT")
        curve.body = body
        curve.align_x = "CENTER"
        curve.align_y = "CENTER"
        curve.size = size
        curve.space_character = spacing
        curve.resolution_u = 5
        obj = bpy.data.objects.new(name, curve)
        printing.objects.link(obj)
        obj.location = (0, y, .0018)
        obj.scale.x = x_scale
        curve.materials.append(mat)

    lettering("ORSON | Wide-tracked signature", "ORSON", .455, .108, 1.44, gold, 1.16)
    lettering("Automatic designation", "AUTOMATIC", -.417, .040, 1.31, ink)

    emblem = [(0, .594), (.027, .619), (0, .651), (-.027, .619)]
    prisms("Faceted lozenge above wordmark", printing,
           [(emblem, 0, .001, .007)], gold, .002)

    def sword(name, angle, length, width, z):
        shoulder = length * .65
        outline = [(-width * .57, -.124), (width * .57, -.124),
                   (width * .64, .13), (width, shoulder), (0, length),
                   (-width, shoulder), (-width * .64, .13)]
        prisms(name + " | Polished sword", hands,
               [(outline, angle, z, z + .015)], gold, .004)
        insert = [(-width * .28, .113), (width * .28, .113),
                  (width * .46, shoulder * .97), (0, length - .054),
                  (-width * .46, shoulder * .97)]
        prisms(name + " | Recess-toned jade inlay", hands,
               [(insert, angle, z + .014, z + .016)], inset, .0007)

    turned("Pinion base collar", hands,
           [(.052, .023), (.060, .028), (.060, .036), (.052, .041)], satin, 36, True)
    sword("Hour hand", radians(305), .565, .046, .041)
    sword("Minute hand", radians(60), .817, .034, .061)
    turned("Polished stepped pinion cap", hands,
           [(.036, .074), (.042, .078), (.042, .084), (.035, .091)], gold, 36, True)
    turned("Pinion center jewel", hands,
           [(.016, .090), (.019, .091), (.014, .093)], inset, 24, True)

    return collection
