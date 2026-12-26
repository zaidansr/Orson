"""Blender -b -P production/studies.py -- bottle|shoe|car proof|film"""
from pathlib import Path
import sys, bpy
from math import *
from mathutils import Vector
root=Path(__file__).resolve().parent
name,mode=sys.argv[-2:]
# Share the watch lighting rig, color management and render settings.
source=(root/'render.py').read_text()
exec(source.split('\nbuild_case()')[0])
exec(source[source.index('def aim'):source.index('bpy.ops.mesh.primitive_plane_add')])
def mat(label,c,m=0,r=.32,glow=0):
    a=bpy.data.materials.new(label)
    a.use_nodes=True
    p=a.node_tree.nodes.get('Principled BSDF').inputs
    p['Base Color'].default_value=(*c,1)
    p['Metallic'].default_value=m
    p['Roughness'].default_value=r
    p['Coat Weight'].default_value=.32 if r<.35 else 0
    if glow:
        p['Emission Color'].default_value=(*c,1)
        p['Emission Strength'].default_value=glow
    return a
def finish(o,a,b=0):
    o.name=a.name
    o.data.materials.append(a)
    if b:
        mod=o.modifiers.new('Edge','BEVEL');mod.width=b;mod.segments=4
        o.modifiers.new('Normals','WEIGHTED_NORMAL')
    return o
def box(pos,size,a,b=.02):
    bpy.ops.mesh.primitive_cube_add(size=1,location=pos)
    o=bpy.context.object;o.dimensions=size
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    return finish(o,a,b)
def cyl(pos,r,h,a,b=.005,rot=(0,0,0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=96,radius=r,depth=h,location=pos,rotation=rot)
    return finish(bpy.context.object,a,b)
def line(points,w,a):
    c=bpy.data.curves.new('Trim','CURVE');c.dimensions='3D';c.bevel_depth=w;c.bevel_resolution=3
    s=c.splines.new('BEZIER');s.bezier_points.add(len(points)-1)
    for p,v in zip(s.bezier_points,points):
        p.co=v;p.handle_left_type=p.handle_right_type='AUTO'
    s.resolution_u=10
    o=bpy.data.objects.new('Trim',c);scene.collection.objects.link(o)
    return finish(o,a)
def loft(rows,a,sub=2):
    n=len(rows[0]); v=sum(rows,[])
    f=[(i+j,i+(j+1)%n,i+n+(j+1)%n,i+n+j) for i in range(0,len(v)-n,n) for j in range(n)]
    f.extend([tuple(reversed(range(n))),tuple(range(len(v)-n,len(v)))])
    mesh=bpy.data.meshes.new(a.name);mesh.from_pydata(v,[],f);mesh.update()
    o=bpy.data.objects.new(a.name,mesh);scene.collection.objects.link(o)
    for p in mesh.polygons:p.use_smooth=True
    o.modifiers.new('Form','SUBSURF').render_levels=sub
    return finish(o,a)
def text(word,z,size,a,y=-.381):
    bpy.ops.object.text_add(location=(0,y,z),rotation=(pi/2,0,0))
    o=bpy.context.object;c=o.data;c.body=word;c.align_x='CENTER';c.align_y='CENTER';c.size=size;c.space_character=1.32;c.extrude=.001
    finish(o,a)
gold=mat('Brass',(.84,.46,.16),.86,.2)
black=mat('Onyx',(.009,.012,.015),.45,.23)
silver=mat('Alloy',(.47,.51,.55),.88,.21)
rubber=mat('Rubber',(.014,.016,.019),0,.57)
ivory=mat('Bone',(.86,.79,.64),.03,.44)
angles=[2*pi*i/48 for i in range(48)]
def power(x,p):return copysign(abs(x)**p,x)
rows = [(-12,0)] + [(3+3*sin(i*pi/48),3-3*cos(i*pi/48)) for i in range(25)] + [(6,18)]
mesh=bpy.data.meshes.new('Sweep')
mesh.from_pydata([(x,y,z) for y,z in rows for x in (-40,40)],[],[(i,i+1,i+3,i+2) for i in range(0,len(rows)*2-2,2)])
wall=bpy.data.objects.new('Sweep',mesh);scene.collection.objects.link(wall)
for poly in mesh.polygons:poly.use_smooth=True
finish(wall,mat('Slate',(.012,.016,.02),.12,.395))
scene.world.color=(.018,.022,.027)
if film and 'draft' in sys.argv:
    scene.cycles.samples=3
    scene.render.resolution_percentage=75
    scene.cycles.max_bounces=2
if 'eco' in sys.argv:
    scene.cycles.samples=2
    scene.render.fps=12
    scene.frame_end=60
if name=='bottle':
    amber=mat('Oxblood lacquer',(.19,.018,.008),.37,.18)
    loft([[(r*power(cos(t),.43),r*.68*power(sin(t),.43),z) for t in angles] for z,r in [(0,.46),(.01,.51),(.04,.55),(.12,.56),(1.18,.56),(1.25,.55),(1.33,.49),(1.4,.23),(1.44,.195),(1.55,.19)]],amber)
    cyl((0,0,1.48),.205,.14,gold)
    cyl((0,0,1.7),.32,.34,black,.023)
    for i in range(96):
        t=i*pi/48
        cyl((.32*cos(t),.32*sin(t),1.7),.006,.292,black,.001)
    cyl((0,0,1.87),.289,.012,gold)
    cyl((0,0,1.877),.274,.01,black)
    box((0,-.378,.73),(.734,.025,.756),gold,.011)
    box((0,-.393,.73),(.715,.009,.737),black,.004)
    for word,z,size in [('O R S O N',.939,.054),('SABLE',.751,.129),('EAU DE PARFUM',.575,.032),('100 ML',.448,.026)]:
        text(word,z,size,mat('Foil',(.93,.62,.28),.48,.3,.32),-.4)
    line([(-.08,-.402,.853),(.08,-.402,.853)],.002,gold)
else:
    exec((root/(name+'.py')).read_text())
bpy.ops.object.camera_add()
cam=scene.camera=bpy.context.object
cam.data.lens=58
for frame in range(1,scene.frame_end+1):
    t=(frame-1)/(scene.frame_end-1);u=t*t*(3-2*t)
    start,end,z0,z1,angle0,angle1,h0,h1={
        'bottle':(3.4,6.45,.77,.94,-.58,.27,1.4,1.54),
        'shoe':(5.38,6.6,.52,.56,-.9,.26,2.5,1.43),
        'car':(7.2,8.35,.5,.53,-.99,-.34,1.07,2.18)}[name]
    d=start+(end-start)*u;theta=angle0+(angle1-angle0)*u
    cam.location=(d*sin(theta),-d*cos(theta),h0+(h1-h0)*u)
    aim(cam,(0,0,z0+(z1-z0)*u))
    sweep.location=(-3+6*t,-2.5,3.8);aim(sweep,(0,0,.6))
    for obj in (cam,sweep):
        for key in ('location','rotation_euler'):obj.keyframe_insert(data_path=key,frame=frame)
if film:
    scene.render.image_settings.file_format='FFMPEG'
    scene.render.ffmpeg.format='MPEG4';scene.render.ffmpeg.codec='H264'
    scene.render.ffmpeg.constant_rate_factor='PERC_LOSSLESS'
    scene.render.filepath=str(root/(name+'.mp4'))
    bpy.ops.wm.save_as_mainfile(filepath=str(root/'cache'/(name+'.blend')))
    bpy.ops.render.render(animation=True)
else:
    for frame in (1,60,120):
        scene.frame_set(frame);scene.render.filepath=str(root/'cache'/f'{name}{frame}.png')
        bpy.ops.render.render(write_still=True)
