# Snap-fit case for the tent sensor. Needs: pip install build123d trimesh. Writes STL and STEP files to ./build
from build123d import *
import os
# x across, y up, z out from the arm. All mm.
BAR,PLAY,T,GAP,LIP=20.0,.2,2.2,6.0,1.6   # bar size, fit allowance, leg thickness, air space under the case, lip under the bar
WALL,FLOOR,IN_W=2.4,2.4,41.0; IN_D=T+BAR+PLAY-FLOOR   # deep enough that the lid lines up with the front of the bar
OW=IN_W+2*WALL; OD=FLOOR+IN_D; LID=2.4
S0,S1=WALL,WALL+21            # sensor chamber
G0,G1=S1+1.8,S1+1.8+5         # open air gap
E0,E1=G1+1.8,G1+1.8+32.8      # ESP32 chamber
OH=E1+WALL
EW,EL,EST=31.5,39.0,5.0       # D1 Mini ESP32 and its stand-off
SW,SHH,SST=25.4,17.78,4.0     # SHT41 board
EX=IN_W/2-0.4-EL/2; EY=(E0+E1)/2
SX,SY=0,S0+1.9+SHH/2
def bx(x0,x1,y0,y1,z0,z1): return Pos((x0+x1)/2,(y0+y1)/2,(z0+z1)/2)*Box(x1-x0,y1-y0,z1-z0)
def cy(x,y,z0,z1,d): return Pos(x,y,(z0+z1)/2)*Cylinder(d/2,z1-z0)
def slot(x,y,w,h,z0,z1):    # rounded bar
    r=min(w,h)/2-.01
    return Pos(x,y,z0)*extrude(SlotOverall(max(w,h),min(w,h),rotation=90 if h>w else 0),z1-z0)
EAR=0
TOP=-GAP; SH=TOP-2.6; BOT=SH-BAR-PLAY   # shelf top, bar top, bar bottom
LX,LW=16.7,6.4                            # lid latches
def hook(z,s):      # lip under the edge of the bar, sloped so it can be pushed on and pulled off
    with BuildPart() as p:
        with BuildSketch(Plane.YZ.offset(-OW/2)):
            with BuildLine(): Polyline((BOT,z-s*.3),(BOT,z+s*LIP),(BOT-.8,z+s*LIP),(BOT-2.6,z-s*.3),close=True)
            make_face()
        extrude(amount=OW)
    return p.part
def latch(x):       # springy arm on the lid with a barb that clicks into the bottom wall
    y=S0+.25; tip=OD-17.8
    with BuildPart() as p:
        with BuildSketch(Plane.YZ.offset(x-LW/2)):
            with BuildLine(): Polyline((y,OD+.1),(y,OD-14.1),(y-.95,OD-14.3),(y-.95,OD-15.0),(y+.25,tip),(y+1.4,tip),(y+1.4,OD-1.6),(y+2.6,OD+.1),close=True)
            make_face()
        extrude(amount=LW)
    return p.part
def body():
    b=bx(-OW/2,OW/2,0,OH,0,OD); b=fillet(b.edges().filter_by(Axis.Z),3)
    b-=bx(-IN_W/2,IN_W/2,E0,E1,FLOOR,OD+1); b-=bx(-IN_W/2,IN_W/2,S0,S1,FLOOR,OD+1)
    b-=bx(-11.8,15,G0,G1,-1,OD+1)                       # air gap, right through
    b-=bx(-IN_W/2,-14,S1-1,E0+1,FLOOR,OD+1)             # wire channel
    # ESP32: four corner rests and corner guides
    for sx in(-1,1):
        for sy in(-1,1):
            cx,cyy=EX+sx*EL/2,EY+sy*EW/2
            b+=bx(*sorted((cx,cx-sx*4.5)),*sorted((cyy,cyy-sy*3)),FLOOR-.1,FLOOR+EST)
    b+=bx(-IN_W/2-.1,EX-EL/2-.3,EY+8,EY+15,FLOOR-.1,FLOOR+EST+3)     # stops the plug pushing the board back
    b+=bx(-IN_W/2-.1,EX-EL/2-.3,EY-15,EY-8,FLOOR-.1,FLOOR+EST+3)
    # SHT41: pegs through its own mounting holes
    for sx in(-1,1):
        for sy in(-1,1):
            x,y=SX+sx*10.16,SY+sy*6.35
            b+=cy(x,y,FLOOR-.1,FLOOR+SST,4.4); b+=cy(x,y,FLOOR,FLOOR+SST+2.6,2.2)
    # windows the lid latches click into
    for sx in(-1,1): b-=bx(sx*LX-LW/2-.4,sx*LX+LW/2+.4,-1,S0+.1,OD-16.9,OD-13.9)
    # back half of the bar clip: leg, shelf and side webs
    b+=bx(-OW/2,OW/2,BOT-2.6,4,0,T)-bx(-OW/2+6,OW/2-6,TOP,-.01,-1,T+1)
    b+=bx(-OW/2,OW/2,SH,TOP,0,OD-.2)
    for sx in(-1,1): b+=bx(*sorted((sx*OW/2,sx*(OW/2-2.4))),SH,.1+3,0,OD-.2)
    b+=hook(T,1)
    b-=bx(-OW,OW,-4.8,-1.6,5,OD-4)               # air in from both sides, under the sensor
    # slots for the lid tongues, top wall
    for x in(-11,11): b-=bx(x-4.2,x+4.2,E1-.1,E1+1.5,OD-3.2,OD-1)
    # USB-C, sized for the plug body with the socket on either face of the board
    usb=bx(IN_W/2-1,OW/2+EAR+1,EY-6.8,EY+6.8,FLOOR-.6,FLOOR+12.4); b-=usb
    # vents: sensor chamber sides and underside, ESP32 chamber top and far side
    for sx in(-1,1):
        for y in(10.5,14.5,18.5): b-=bx(*sorted((sx*(IN_W/2-1),sx*(OW/2+1))),y-1,y+1,5.5,OD-3)
    for x in(-9,-5.4,-1.8,1.8,5.4,9): b-=bx(x-1,x+1,-1,S0+1,5.5,OD-3)
    for x in(-15,-5,0,5,15): b-=bx(x-1,x+1,E1-1,OH+1,5.5,OD-4.4)
    for y in(EY-4,EY,EY+4): b-=bx(-OW/2-1,-IN_W/2+1,y-1,y+1,8,OD-3)
    return b
def lid():
    l=bx(-OW/2,OW/2,BOT-2.6,OH,OD,OD+LID); l=fillet(l.edges().filter_by(Axis.Z),3)
    l+=hook(OD,-1)&bx(-OW/2+3,OW/2-3,-99,99,-99,99)
    c=.25
    def ring(y0,y1):
        r=bx(-IN_W/2+c,IN_W/2-c,y0+c,y1-c,OD-1.8,OD+.1); return r-bx(-IN_W/2+c+1.4,IN_W/2-c-1.4,y0+c+1.4,y1-c-1.4,OD-3,OD+.05)
    r1=ring(E0,E1); r2=ring(S0,S1)
    r2-=bx(-IN_W/2-1,-12.6,0,S0+4,OD-3,OD); r2-=bx(12.6,IN_W/2+1,0,S0+4,OD-3,OD)
    for sx in(-1,1): l+=latch(sx*LX)
    for r in(1,): r1-=bx(-IN_W/2-1,-13.4,E0-1,E0+3,OD-3,OD); r2-=bx(-IN_W/2-1,-13.4,S1-3,S1+1,OD-3,OD)
    r1-=bx(IN_W/2-3,IN_W/2+1,EY-7.2,EY+7.2,OD-3,OD)
    l+=r1; l+=r2
    for x in(-11,11): l+=bx(x-3.8,x+3.8,E1-3,E1+1.1,OD-2.8,OD-1.3); l+=bx(x-3.8,x+3.8,E1-3,E1-.25,OD-2.8,OD+.1)
    # posts that keep the boards down
    top=FLOOR+EST+1.6
    for sy in(-1,1):
        x=EX-EL/2+2; y=EY+sy*(EW/2-2); l+=bx(x-1.9,x+1.9,y-1.6,y+1.6,top+.4,OD+.1)
        x=EX+EL/2-2.2; l+=bx(x-1.9,x+1.9,y-1.6,y+1.6,top+2.6,OD+.1)
    for sx in(-1,1): x=SX+sx*10.16;y=SY+6.35; p=cy(x,y,FLOOR+SST+1.6+.4,OD+.1,4.4)-cy(x,y,FLOOR,FLOOR+SST+3.4,2.8); l+=p
    l-=bx(-11.8,15,G0,G1,OD-3,OD+LID+1)
    l-=slot(0,-3.2,26,3,OD-3,OD+LID+1)              # and from the front
    # ESP32 vents are the Sonic Labs waveform
    for x,h in((-10,7),(-5,15),(0,20),(5,11),(10,5)): l-=slot(x,EY,3,h,OD-3,OD+LID+1)
    for y in(7.5,11,14.5,18): l-=slot(0,y+.6,15,1.9,OD-3,OD+LID+1)
    return l
B,L=body(),lid()
esp=bx(EX-EL/2,EX+EL/2,EY-EW/2,EY+EW/2,FLOOR+EST,FLOOR+EST+1.6)
mod=bx(EX-EL/2,EX-EL/2+25.5,EY-9,EY+9,FLOOR+EST+1.6,FLOOR+EST+4.9)
jack=lambda up:bx(EX+EL/2-6.3,EX+EL/2+1.2,EY-4.5,EY+4.5,*( (FLOOR+EST+1.6,FLOOR+EST+4.9) if up else (FLOOR+EST-3.3,FLOOR+EST)))
sht=bx(SX-SW/2,SX+SW/2,SY-SHH/2,SY+SHH/2,FLOOR+SST,FLOOR+SST+1.6)
for sx in(-1,1):
    for sy in(-1,1): sht-=cy(SX+sx*10.16,SY+sy*6.35,0,20,2.5)
qt=bx(SX-SW/2,SX-SW/2+4.3,SY-3,SY+3,FLOOR+SST+1.6,FLOOR+SST+4.6)+bx(SX+SW/2-4.3,SX+SW/2,SY-3,SY+3,FLOOR+SST+1.6,FLOOR+SST+4.6)
vol=lambda a,b:(lambda i:0 if i is None else sum(s.volume for s in (i.solids() if hasattr(i,'solids') else i)))(a&b)
if __name__=='__main__':
    import trimesh,glob,shutil
    bar=bx(-60,60,BOT+PLAY/2,SH-PLAY/2,T+PLAY/2,OD-PLAY/2)
    print('body',B.bounding_box().size,'lid',L.bounding_box().size,'solids',len(B.solids()),len(L.solids()),B.is_valid,L.is_valid)
    for n,p in dict(esp=esp,module=mod,usb_top=jack(1),usb_bottom=jack(0),sht=sht,qt=qt,bar=bar).items():print(n,round(vol(B,p),2),round(vol(L,p),2))
    print('lid/body',round(vol(B,L),3)); 
    out=lambda z:Pos(0,0,z)*L
    print('barb holds: overlap if lid is pulled 1 mm',round(vol(B,out(1)),2),'mm3')
    shutil.rmtree('build',ignore_errors=True);os.makedirs('build')
    ex=lambda p,n: export_stl(Pos(0,0,-p.bounding_box().min.Z)*p,f'build/{n}.stl',tolerance=.02,angular_tolerance=.2)
    for side in('left','right'):
        m=(lambda p:p) if side=='right' else (lambda p:mirror(p,Plane.YZ))
        ex(m(B),f'snap-case-body-usb-{side}'); ex(Rot(180,0,0)*m(L),f'snap-case-lid-usb-{side}')
    t=bx(-3,3,BOT-2.6,SH+2.6,0,T)+bx(-3,3,SH,SH+2.6,0,OD+LID)+bx(-3,3,BOT-2.6,SH+2.6,OD,OD+LID)+((hook(T,1)+hook(OD,-1))&bx(-3,3,-99,99,-99,99))
    ex(Rot(0,90,0)*t,'TEST-FIRST-bar-fit')
    B.label,L.label='body','lid'; export_step(Compound(children=[B,L]),'build/snap-case.step')
    for f in sorted(glob.glob('build/*.stl')):
        t=trimesh.load(f);print(f,t.is_watertight,t.extents.round(1),round(t.volume/1000,1),'cm3')
