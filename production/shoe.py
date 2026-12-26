# Running shoe, toe toward -X
knit=mat('Marine woven upper',(.035,.114,.145),0,.62)
mint=mat('Seafoam piping',(.36,.81,.7),.08,.38)
orange=mat('Signal',(.95,.105,.018),.12,.37)
foam=mat('Foam',(.78,.76,.64),0,.52)
for a in [knit,foam]:
    tree=a.node_tree
    noise=tree.nodes.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=230
    bump=tree.nodes.new('ShaderNodeBump');bump.inputs['Strength'].default_value=.55;bump.inputs['Distance'].default_value=.008
    tree.links.new(noise.outputs[0],bump.inputs['Height'])
    tree.links.new(bump.outputs[0],tree.nodes.get('Principled BSDF').inputs['Normal'])
def shell(data,a,p=.54):
    return loft([[(x,w*power(cos(t),p),(hi+lo)/2+(hi-lo)/2*power(sin(t),p)) for t in angles] for x,w,lo,hi in data],a)
profile=[(-1.54,.06,.24,.33),(-1.48,.26,.148,.33),(-1.28,.432,.045,.29),(-.9,.495,0,.26),(-.6,.48,0,.26),(-.24,.41,.02,.29),(.1,.35,.085,.33),(.52,.39,.035,.37),(.93,.435,0,.4),(1.29,.39,.045,.44),(1.48,.24,.18,.48),(1.5,.11,.28,.46)]
shell(profile,foam,.37)
shell([(x,w*.99,z-.004,z+.065) for x,w,z,h in profile],rubber,.38)
shell([(x,w*.994,h-.057,h+.019) for x,w,z,h in profile],mint,.39)
upper=[(-1.48,.09,.26,.35),(-1.37,.31,.24,.47),(-1.15,.43,.205,.51),(-.72,.475,.2,.54),(-.46,.43,.21,.59),(-.08,.36,.25,.74),(.22,.34,.26,.94),(.44,.34,.29,.99),(.75,.38,.29,.83),(1.09,.38,.31,.95),(1.32,.31,.35,1.02),(1.4,.14,.38,.92)]
shell(upper,knit,.76)
def oval(pos,size,a):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64,ring_count=32,location=pos)
    ob=bpy.context.object;ob.scale=size
    for f in ob.data.polygons:f.use_smooth=True
    finish(ob,a)
oval((.86,0,.897),(.43,.265,.087),mat("Lining",(.002,.003,.004),0,.95))
line([(.862+.408*cos(t),.256*sin(t),.925+.05*cos(2*t)) for t in angles+[2*pi]],.051,knit)
line([(1.29,-.054,.82),(1.39,-.054,1.137),(1.39,.054,1.137),(1.29,.054,.82)],.029,orange)
for side in [-1,1]:
    def pipe(points,w,a):line([(x,side*y,z) for x,y,z in points],w,a)
    pipe([(-1.42,.24,.34),(-1.17,.41,.39),(-.8,.47,.36),(-.42,.42,.41),(.13,.32,.77),(.35,.259,.88)],.022,mint)
    pipe([(.33,.334,.56),(.66,.359,.52),(1.1,.37,.58),(1.34,.26,.79)],.023,orange)
    pipe([(.28,.38,.21),(.72,.417,.18),(1.16,.42,.2),(1.42,.31,.29)],.018,knit)
    for i in range(3):
        x=-.38+.166*i
        pipe([(x,.41-.025*i,.32),(x+.16,.38-.02*i,.44),(x+.36,.341-.008*i,.59+.051*i)],.022,ivory)
    for i in range(6):
        x=-.52+i*.147;z=.548+.064*i
        oval((x,side*.206,z-.025),(.056,.047,.035),orange)
        line([(x,side*.209,z),(x+.06,0,z+.091),(x+.125,-side*.207,z+.054)],.017,ivory)
for i in range(13):
    x=-1.2+.051*i
    for j in range(-3,4):
        oval((x,.053*j,.506+.08*(x+1.2)-.038*(j/3)**2),(.009,.009,.005),rubber)
