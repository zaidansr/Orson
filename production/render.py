"""Run with Blender 4.3 -b -t 6 -P production/render.py -- proof|film"""
from pathlib import Path
import sys, math, bpy
from mathutils import Vector
root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))
from dial import build_dial
from case import build_case

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
film = sys.argv[-1] == 'film'
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for backend in ('OPTIX', 'CUDA'):
    try:
        prefs.compute_device_type = backend
        prefs.get_devices()
        for device in prefs.devices:
            device.use = device.type == backend
        if any(d.use for d in prefs.devices):
            scene.cycles.device = 'GPU'
            print('Renderer', backend, flush=True)
            break
    except TypeError:
        continue
scene.cycles.samples = 12 if film else 5
scene.cycles.use_denoising = True
if scene.cycles.device == 'GPU' and backend == 'OPTIX':
    scene.cycles.denoiser = 'OPTIX'
scene.cycles.max_bounces = 4
scene.cycles.sample_clamp_indirect = 3
scene.render.use_persistent_data = True
scene.render.resolution_x, scene.render.resolution_y = (1280,720) if film else (640,360)
scene.render.resolution_percentage = 100
scene.render.fps = 24
scene.frame_end = 120
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Night')
scene.world.color = (.085,.105,.125)
build_case()
build_dial()

def aim(obj, target, roll=0):
    q = (Vector(target)-obj.location).to_track_quat('-Z','Y')
    obj.rotation_euler = q.to_euler()
    obj.rotation_euler.rotate_axis('Z', roll)

def strip(name, pos, width, height, power, tint):
    data = bpy.data.lights.new(name, 'AREA')
    data.shape = 'RECTANGLE'
    data.size, data.size_y = width, height
    data.energy, data.color = power, tint
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    ob.location = pos
    aim(ob,(0,0,0))
    return ob

strip('North silk',(-3,3,4),1.5,5,220,(.88,.94,1))
strip('Edge',(3,1,.6),.45,5,180,(1,.8,.57))
strip('Cold rim',(-3,-1,.3),.6,4,110,(.59,.8,1))
strip('Soft return',(1,-4,3),4,2,125,(1,.94,.87))
sweep = strip('Traveling reflection',(0,3,3),.55,3,75,(1,.94,.8))
bpy.ops.mesh.primitive_plane_add(size=100,location=(0,0,-3.6))
floor = bpy.data.materials.new('Velvet')
floor.diffuse_color=(.004,.009,.012,1)
bpy.context.object.data.materials.append(floor)
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.lens = 68
cam.data.dof.use_dof = True
cam.data.dof.aperture_fstop = 1.6
for frame in range(1,121):
    t=(frame-1)/119
    u=t*t*(3-2*t)
    target=(.08*(1-u),.21*(1-u),.03)
    cam.location=(1.52-1.98*u,-2.65+.48*u,1.52+5.88*u)
    aim(cam,target,-.13+.67*u)
    cam.data.dof.focus_distance=(cam.location-Vector(target)).length
    sweep.location=(-2.8+5.6*t,2.25,3.4)
    aim(sweep,(0,0,0))
    for obj in (cam,sweep):
        for key in ('location','rotation_euler'):
            obj.keyframe_insert(data_path=key,frame=frame)
    cam.data.dof.keyframe_insert(data_path='focus_distance',frame=frame)

if __name__ == '__main__':
    if film:
        scene.render.image_settings.file_format='FFMPEG'
        scene.render.ffmpeg.format='MPEG4'
        scene.render.ffmpeg.codec='H264'
        scene.render.ffmpeg.constant_rate_factor='PERC_LOSSLESS'
        scene.render.filepath=str(root/'Orson.mp4')
        bpy.ops.wm.save_as_mainfile(filepath=str(root/'cache'/'Orson.blend'))
        bpy.ops.render.render(animation=True)
    else:
        for frame in (60,1,120):
            scene.frame_set(frame)
            scene.render.filepath=str(root/'cache'/f'{frame}.png')
            bpy.ops.render.render(write_still=True)
