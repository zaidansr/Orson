"""Trusted headless renderer. Input is a validated JSON document, never model code."""
import json
import math
import sys
from pathlib import Path
import bpy
from mathutils import Vector, Matrix
sys.path.insert(0, str(Path(__file__).resolve().parent))
from asset import build_asset

job_path = Path(sys.argv[-1])
job = json.loads(job_path.read_text(encoding='utf-8-sig'))
dest = job_path.parent
asset, shot = job['asset'], job['shot']
frames = job['frames']
quality = job['quality']
preview = quality in ('draft','still')
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for backend in ('OPTIX','CUDA','HIP','METAL'):
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == backend
        if any(d.use for d in prefs.devices):
            scene.cycles.device = 'GPU'
            if backend == 'OPTIX':
                scene.cycles.denoiser = 'OPTIX'
            break
    except (TypeError,RuntimeError):
        continue
scene.cycles.samples = {'still':5,'draft':4,'720':12,'1080':20}[quality]
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.cycles.sample_clamp_indirect = 3
scene.render.use_persistent_data = True
scene.render.fps = 24
scene.frame_end = frames
scene.render.resolution_percentage = 100
scene.view_settings.look = 'AgX - Medium High Contrast'

def resolution(h):
    w = round(h*16/9)
    scene.render.resolution_x,scene.render.resolution_y = {'16:9':(w,h),'9:16':(h,w),'1:1':(h,h)}[job['aspect']]
resolution(360 if preview else int(quality))

def rgb(value):
    return tuple((c/255)**2.2 for c in bytes.fromhex(value[1:]))

def aim(o,point,roll=0):
    o.rotation_euler=(Vector(point)-o.location).to_track_quat('-Z','Y').to_euler()
    o.rotation_euler.rotate_axis('Z',math.radians(roll))

def light(name,pos,w,h,energy,tint):
    data=bpy.data.lights.new(name,'AREA')
    data.shape='RECTANGLE'
    data.size=w
    data.size_y=h
    data.energy=energy*shot['power']
    data.color=tint
    o=bpy.data.objects.new(name,data)
    scene.collection.objects.link(o)
    o.location=pos
    aim(o,(0,0,.74))
    return o

def emission(name,color):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    tree=m.node_tree
    e=tree.nodes.new('ShaderNodeEmission')
    e.inputs[0].default_value=(*color,1)
    tree.links.new(e.outputs[0],tree.nodes.get('Material Output').inputs[0])
    return m

bg=rgb(shot['background'])
scene.world=bpy.data.worlds.new('Environment')
scene.world.color=tuple(.06+.24*c for c in bg)
# A seamless curved sweep follows the initial view instead of intersecting side shots.
floor=shot['floor']
base=-3 if floor=='floating' else -.006
rows=[(-60,0)]+[(4+4*math.sin(i*math.pi/64),4-4*math.cos(i*math.pi/64)) for i in range(33)]+[(8,45)]
mesh=bpy.data.meshes.new('Backdrop')
mesh.from_pydata([(x,y,z+base) for y,z in rows for x in (-60,60)],[],
                 [(i,i+1,i+3,i+2) for i in range(0,len(rows)*2-2,2)])
wall=bpy.data.objects.new('Cyclorama',mesh)
scene.collection.objects.link(wall)
wall.rotation_euler.z=math.radians(shot['keys'][0]['yaw'])
for f in mesh.polygons:f.use_smooth=True
surface=bpy.data.materials.new('Set')
surface.use_nodes=True
tree=surface.node_tree
bsdf=tree.nodes.get('Principled BSDF')
bsdf.inputs['Base Color'].default_value=(*bg,1)
bsdf.inputs['Roughness'].default_value=.23 if floor=='gloss' else .68
if floor=='stone':
    noise=tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value=390
    noise.inputs['Detail'].default_value=5
    ramp=tree.nodes.new('ShaderNodeValToRGB')
    for i,fac in enumerate((.46,1.15)):
        ramp.color_ramp.elements[i].color=tuple(v*fac for v in bg)+(1,)
    bump=tree.nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value=.008
    bump.inputs['Strength'].default_value=.5
    tree.links.new(noise.outputs[0],ramp.inputs[0])
    tree.links.new(ramp.outputs[0],bsdf.inputs['Base Color'])
    tree.links.new(noise.outputs[0],bump.inputs['Height'])
    tree.links.new(bump.outputs[0],bsdf.inputs['Normal'])
wall.data.materials.append(surface)
key,rim=rgb(shot['keyLight']),rgb(shot['rimLight'])
light('Key',(-2.6,-2.4,4),3.3,3.5,370,key)
light('Rim',(2.2,2.4,2.9),.66,3.2,390,rim)
light('Return',(2.3,-2.4,1.55),2.8,3.1,108,(.94,.96,1))
light('Horizon',(-2,2.5,1.9),.42,3.6,168,rim)
strip=light('Silk',(0,-2,4),.55,2.3,95,key)
objects=build_asset(asset)
for part_id in shot.get('hidden',[]):
    for obj in objects.get(part_id,[]):
        obj.hide_render=True
parts={p['id']:p for p in asset['parts']}
bpy.context.view_layer.update()
originals={o:o.matrix_world.copy() for group in objects.values() for o in group}
centers={o:sum((o.matrix_world @ Vector(v) for v in o.bound_box), Vector())/8 for o in originals}
bpy.ops.object.camera_add()
cam=scene.camera=bpy.context.object
cam.data.lens=shot['focal']
cam.data.sensor_fit='HORIZONTAL'
cam.data.sensor_width=36
cam.data.clip_start=.005
cam.data.dof.use_dof=True
cam.data.dof.aperture_fstop=8.0
caption=None
if shot['headline'].strip():
    bpy.ops.object.text_add()
    caption=bpy.context.object
    caption.data.body=shot['headline']
    caption.data.align_x='CENTER'
    caption.data.align_y='CENTER'
    caption.data.space_character=1.15
    caption.parent=cam
    caption.data.materials.append(emission('Typography',tuple(c*2 for c in rgb(shot['headlineColor']))))
    caption.visible_shadow=False
    caption.visible_glossy=False
    caption.visible_diffuse=False
    bpy.context.view_layer.update()
    font_width=max(caption.dimensions.x,.1)

def ease(x):
    x=max(0,min(x,1))
    return x*x*(3-2*x)

def set_view(frame):
    lo,hi=job['range']
    t=lo+(hi-lo)*((frame-1)/max(1,frames-1))
    keys=shot['keys']
    a,b=keys[-2:]
    for left,right in zip(keys,keys[1:]):
        if t<=right['at']:
            a,b=left,right
            break
    u=ease((t-a['at'])/max(.00001,b['at']-a['at']))
    def lerp(k):
        return a[k]+(b[k]-a[k])*u
    target=Vector(a['target']).lerp(Vector(b['target']),u)
    yaw=math.radians(lerp('yaw'))
    pitch=math.radians(lerp('pitch'))
    distance=lerp('width')*cam.data.lens/36
    cam.location=target+distance*Vector((math.sin(yaw)*math.cos(pitch),-math.cos(yaw)*math.cos(pitch),math.sin(pitch)))
    aim(cam,target,lerp('roll'))
    cam.data.dof.focus_distance=distance
    # For isolated macro passes keep the focus subject and cut away a distant
    # foreground obstruction (e.g. the opposite side of a hollow assembly).
    if shot.get('isolate', False):
        cam.data.clip_start=max(.005, distance-max(.18,lerp('width')*.46))
    strip.location=(-2.3+4.6*t,-2.2,4)
    aim(strip,(0,0,.8))
    if caption:
        caption.hide_render=t<shot['headlineAt']
        w=lerp('width')*.65
        h=w*scene.render.resolution_y/scene.render.resolution_x
        x, y = shot.get('headlinePos', (.5, .82))
        x, y = max(.1, min(.9, x)), max(.1, min(.9, y))
        caption.location=(w*(x-.5),h*(.5-y),-distance*.65)
        safe_width = 2 * (min(x,1-x) - .04)
        caption.scale=(min(w*safe_width/font_width,h*shot.get('headlineScale', .115)),)*3
    root=Matrix.Translation((0,0,max(0,lerp('lift')))) @ Matrix.Rotation(math.radians(lerp('turn')),4,'Z')
    transforms={}
    def apply_move(move,pivot):
        f=ease((t-move['start'])/max(.0001,move['end']-move['start']))
        if move['start']==0 and move['end']<=.001:f=1.0
        delta=Vector(move['offset'])*f
        angle=move.get('fromDegrees',0)*(1-f)+move['degrees']*f
        rot=Matrix.Rotation(math.radians(angle),4,move['axis'])
        return Matrix.Translation(pivot+delta) @ rot @ Matrix.Translation(-pivot)
    def world(part_id):
        if part_id in transforms:return transforms[part_id]
        p=parts[part_id]
        trans=world(p['parentId']) if p.get('parentId') else root
        pivot=Vector(p['pivot'])
        for move in shot['moves']:
            if move['part']!=part_id:continue
            trans=trans @ apply_move(move,pivot)
        transforms[part_id]=trans
        return trans
    for part_id,group in objects.items():
        m=world(part_id)
        ancestry={part_id}
        parent=parts[part_id].get('parentId')
        while parent:
            ancestry.add(parent)
            parent=parts[parent].get('parentId')
        for o in group:
            basis=m
            for move in shot['moves']:
                if move['part'] in ancestry or not ancestry.intersection(move.get('attached',[])):continue
                side=move.get('side','both')
                if side=='left' and centers[o].x>0 or side=='right' and centers[o].x<0:continue
                basis=basis @ apply_move(move,Vector(parts[move['part']]['pivot']))
            o.matrix_world=basis @ originals[o]

def keyframe_all():
    # A camera-only shot needs no animation curves on the product itself.
    values={(k['lift'],k['turn']) for k in shot['keys']}
    animated=[cam,strip]
    if shot['moves'] or len(values)>1:
        animated.extend(originals)
    for frame in range(1,frames+1):
        set_view(frame)
        for o in animated:
            for key in ('location','rotation_euler'):
                o.keyframe_insert(data_path=key,frame=frame)
        cam.data.dof.keyframe_insert(data_path='focus_distance',frame=frame)
        if shot.get('isolate',False):cam.data.keyframe_insert(data_path='clip_start',frame=frame)
        if caption:
            for key in ('location','scale','hide_render'):
                caption.keyframe_insert(data_path=key,frame=frame)

def masks():
    scene.cycles.samples=1
    scene.cycles.use_denoising=False
    scene.cycles.max_bounces=0
    scene.cycles.filter_width=.01
    scene.render.film_transparent=True
    cam.data.dof.use_dof=False
    scene.view_settings.view_transform='Raw'
    scene.view_settings.look='None'
    scene.render.dither_intensity=0
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGB'
    scene.render.image_settings.color_depth='8'
    resolution(360)
    wall.hide_render=True
    if caption:caption.data.materials[0]=emission('Caption ID',(0,0,0))
    for i,group in enumerate(objects.values(),1):
        m=emission('Part '+str(i),(i/255,0,0))
        for o in group:
            o.data.materials.clear()
            o.data.materials.append(m)
    scene.render.filepath=str(dest/'masks'/'######')
    print('ORSON MASKS',flush=True)
    bpy.ops.render.render(animation=True)

if quality=='still':
    import array
    blocked=[]
    checks=[('poster',max(1,frames//2)),('first',1),('end',frames)]
    if shot['moves'] and frames>6:
        move=max(shot['moves'],key=lambda m:abs(m['degrees']-m.get('fromDegrees',0))+Vector(m['offset']).length)
        beat=round((move['start']+(move['end']-move['start'])*.72)*(frames-1))+1
        if min(abs(beat-n) for _,n in checks)>frames*.1:checks.append(('action',beat))
    for label,frame in checks:
        set_view(frame)
        scene.render.image_settings.file_format='PNG'
        scene.render.filepath=str(dest/(label+'.png'))
        bpy.ops.render.render(write_still=True)
        # Check the decoded frame, independently of the text/vision review.
        image=bpy.data.images.load(scene.render.filepath, check_existing=False)
        try:
            values=array.array('f',[0])*len(image.pixels)
            image.pixels.foreach_get(values)
            if max(max(values[channel::4]) for channel in range(3))<.013:
                blocked.append(label)
        finally:
            bpy.data.images.remove(image)
    report={'version':2,'blocked':blocked,'frames':sorted(checks,key=lambda entry:entry[1])}
    (dest/'proof.json').write_text(json.dumps(report))
else:
    keyframe_all()
    scene.render.image_settings.file_format='FFMPEG'
    scene.render.ffmpeg.format='MPEG4'
    scene.render.ffmpeg.codec='H264'
    scene.render.ffmpeg.constant_rate_factor='PERC_LOSSLESS'
    scene.render.filepath=str(dest/'clip.mp4')
    if not job.get('masksOnly',False):
        bpy.ops.render.render(animation=True)
    if job.get('masks',True):masks()
