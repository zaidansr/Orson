"""Rebuild the original rig for aligned object passes or a bounded material revision."""
import sys, json, bpy
from pathlib import Path
root=Path(__file__).resolve().parent
sys.path.insert(0,str(root))
from render import scene, cam
parts=['dial','hands','indices','case','strap','print']
def part_for(o):
    if o.name.startswith('Lacquered dial'): return 'dial'
    if o.name.startswith('Bracelet_'): return 'strap'
    for c in o.users_collection:
        for prefix,part in [('04 |','hands'),('03 |','print'),('02 |','indices'),('01 |','indices')]:
            if c.name.startswith(prefix): return part
    return 'case' if o.parent or o.name.startswith('Case') else None

mask=sys.argv[-1]=='masks'
if mask:
    scene.cycles.samples=1
    scene.cycles.use_denoising=False
    scene.cycles.max_bounces=0
    scene.cycles.filter_width=.01
    scene.render.resolution_percentage=50
    scene.render.film_transparent=True
    cam.data.dof.use_dof=False
    scene.view_settings.view_transform='Raw'
    scene.view_settings.look='None'
    scene.render.dither_intensity=0
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGB'
    scene.render.filepath=str(root.parent/'public'/'masks'/'##')
    ids={}
    for i,part in enumerate(parts,1):
        m=bpy.data.materials.new(part)
        m.use_nodes=True
        tree=m.node_tree
        em=tree.nodes.new('ShaderNodeEmission')
        em.inputs['Color'].default_value=tuple(float(bool(i & bit)) for bit in (1,2,4))+(1,)
        tree.links.new(em.outputs[0],tree.nodes.get('Material Output').inputs[0])
        ids[part]=m
else:
    output=Path(sys.argv[-2])
    edits=json.loads(sys.argv[-1])
    scene.render.resolution_x,scene.render.resolution_y=1280,720
    scene.cycles.samples=12
    scene.render.image_settings.file_format='FFMPEG'
    scene.render.ffmpeg.format='MPEG4'
    scene.render.ffmpeg.codec='H264'
    scene.render.ffmpeg.constant_rate_factor='PERC_LOSSLESS'
    scene.render.filepath=str(output)

for o in scene.objects:
    if o.type not in ('MESH','FONT','CURVE'):continue
    part=part_for(o)
    if mask:
        print('PASS',part,o.name)
        if not part:o.hide_render=True;continue
        o.data.materials.clear()
        o.data.materials.append(ids[part])
    elif part in edits:
        change=edits[part]
        for slot in o.material_slots:
            if not slot.material:continue
            m=slot.material.copy()
            slot.material=m
            m.use_nodes=True
            tree=m.node_tree
            shader=next(n for n in tree.nodes if n.type=='BSDF_PRINCIPLED')
            rgb=tuple((v/255)**2.2 for v in bytes.fromhex(change['color'][1:]))
            for key,value in [('Base Color',rgb+(1,)),('Metallic',change['metalness']),('Roughness',change['roughness'])]:
                socket=shader.inputs[key]
                if key=='Base Color' and part=='dial' and socket.is_linked:
                    for stop in socket.links[0].from_node.color_ramp.elements:
                        stop.color=tuple(c*(1-.8*stop.position) for c in rgb)+(1,)
                    continue
                for link in list(socket.links):tree.links.remove(link)
                socket.default_value=value
bpy.ops.render.render(animation=True)
