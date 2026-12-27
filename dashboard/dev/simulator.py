"""Pretend printer, for working on the dashboard without the real one. Needs: pip install aiohttp pillow

  python simulator.py
  python ../serve.py --printer 127.0.0.1:8899
  then open http://localhost:8074/?host=127.0.0.1:8899&tent=http://127.0.0.1:8899/tent

Change what it is doing at http://127.0.0.1:8899/ctl, for example ?p=0.5 (progress), ?st=paused, ?fil=0 (filament out), ?tt=48 (tent C),
?cam=0 (camera off, 2 = hangs, 3 = stream only)
"""
import asyncio,io,math,time,json,random
from aiohttp import web
from PIL import Image,ImageDraw
def make(layers,w,d,step,lh=.2,pause=None,big=False):
    o=[";FLAVOR:Marlin","M82","G28","G92 E0","G1 F1200 X5 Y20 Z.28","G1 F1200 X5 Y190 E6"];s={'e':6.0,'x':5,'y':190}
    def mv(x,y,f): s['e']+=math.hypot(x-s['x'],y-s['y'])*.033;s['x'],s['y']=x,y;o.append(f"G1 F{f*60} X{x:.3f} Y{y:.3f} E{s['e']:.5f}")
    def tr(x,y): s['x'],s['y']=x,y;o.append(f"G0 F9000 X{x:.3f} Y{y:.3f}")
    x0,y0=110-w/2,110-d/2;x1,y1=x0+w,y0+d;start=len("\n".join(o))
    def ring(i,f):
        n=24 if big else 1;pts=[]
        c=[(x0+i,y0+i),(x1-i,y0+i),(x1-i,y1-i),(x0+i,y1-i),(x0+i,y0+i)]
        tr(*c[0])
        for a,b in zip(c,c[1:]):
            for q in range(1,n+1): mv(a[0]+(b[0]-a[0])*q/n,a[1]+(b[1]-a[1])*q/n,f)
    for L in range(layers):
        o.append(f";LAYER:{L}");o.append(f"G0 Z{.28+lh*L:.2f}")
        if L==0:o.append(";TYPE:SKIRT");ring(-5,20)
        if pause==L:o.append("M25")
        o.append(";TYPE:WALL-OUTER");ring(0,30);o.append(";TYPE:WALL-INNER");ring(.45,60);ring(.9,60)
        solid=L<3 or L>=layers-3;o.append(";TYPE:SKIN" if solid else ";TYPE:FILL");y=y0+1.5
        while y<y1-1.4: tr(x0+1.4,y);mv(x1-1.4,y,40 if solid else 100);y+=.45 if solid else step
    return "\n".join(o),start
FILES={"small.gcode":(15,)+make(15,75,58,1.2,pause=8),"House tall.gcode":(350,)+make(350,140,90,2.5,big=True)}
print({k:len(v[1])//1024 for k,v in FILES.items()},flush=True)
IDX={}
for k,(n,G,s) in FILES.items():
    p=0;a=[];x=y=0;z=.28
    for l in G.split("\n"):
        for t in l.split():
            if t[0]=="X" and t[1:2].isdigit():x=float(t[1:])
            elif t[0]=="Y" and t[1:2].isdigit():y=float(t[1:])
            elif t[0]=="Z" and t[1:2].isdigit():z=float(t[1:])
        a.append((p,x,y,z));p+=len(l)+1
    IDX[k]=a
import bisect
c={"f":"small.gcode","st":"printing","p":.4,"rate":0.0008,"bed":65.2,"noz":220,"nt":220,"bt":65,"fil":1,"hist":"completed","t0":time.time(),"down":0,"tt":31.4,"th":38.0,"tok":1,"cam":1,"shots":0}
def frac():return min(.9999,c["p"]+(time.time()-c["t0"])*c["rate"])
def st():
    a=c["st"];act=a in("printing","paused","complete","error");n,G,s=FILES[c["f"]];f=frac() if act else 0
    pos=int(s+(len(G)-s)*f);i=max(0,bisect.bisect(IDX[c["f"]],(pos,))-6);_,x,y,z=IDX[c["f"]][i]
    return {"webhooks":{"state":"ready"},"print_stats":{"filename":c["f"] if act else "","print_duration":4000*f if act else 0,"filament_used":2500*f if act else 0,"state":a,"message":"Heater fault" if a=="error" else "","info":{"total_layer":None,"current_layer":None}},
    "virtual_sdcard":{"progress":f,"file_position":pos if act else 0,"file_size":len(G)},"display_status":{"message":None},"motion_report":{"live_position":[x,y,z,0],"live_velocity":60,"live_extruder_velocity":.665},"gcode_move":{"gcode_position":[x,y,z,0]},
    "extruder":{"temperature":c["noz"],"target":c["nt"],"power":.24},"heater_bed":{"temperature":c["bed"],"target":c["bt"],"power":.09},"filament_switch_sensor filament_sensor":{"enabled":True,"filament_detected":bool(c["fil"])}}
C={"Access-Control-Allow-Origin":"*"};J=lambda x:web.json_response({"result":x},headers=C)
im=Image.new("RGB",(1280,720),(60,74,80));dr=ImageDraw.Draw(im);dr.rectangle((420,380,860,560),fill=(20,20,20));dr.text((40,40),"SIMULATED CAMERA",fill="white");b=io.BytesIO();im.save(b,"JPEG");B=b.getvalue()
t=io.BytesIO();Image.new("RGBA",(300,300),(220,170,40,255)).save(t,"PNG");T=t.getvalue()
R=web.RouteTableDef()
@R.get("/ctl")
async def ctl(r):
    for k,v in r.query.items():c[k]=type(c[k])(float(v)) if not isinstance(c[k],str) else v
    if "p" in r.query or "f" in r.query:c["t0"]=time.time()
    return web.Response(text="ok")
@R.get("/websocket")
async def ws(r):
    w=web.WebSocketResponse();await w.prepare(r);k=None
    async def push():
        while 1:
            await asyncio.sleep(.25)
            if c["down"]:await w.close();return
            await w.send_json({"method":"notify_status_update","params":[st(),1]})
    async for m in w:
        d=m.json();await w.send_json({"id":d["id"],"result":{"status":st()}})
        if"subscribe"in d["method"]:k=asyncio.create_task(push())
    if k:k.cancel()
    return w
def md(f):n,G,s=FILES[f];return {"size":len(G),"modified":1,"gcode_start_byte":s,"gcode_end_byte":len(G),"layer_count":n,"estimated_time":4200,"layer_height":.2,"first_layer_height":.28,"thumbnails":[{"width":300,"relative_path":".thumbs/a.png"}]}
@R.get("/server/files/metadata")
async def meta(r):return J(md(r.query["filename"]))
@R.get("/server/temperature_store")
async def temps(r):return J({"extruder":{"temperatures":[min(220,30+i*1.2)+math.sin(i/5)*.5 for i in range(600)],"targets":[220]*600},"heater_bed":{"temperatures":[min(65,25+i*.2) for i in range(600)],"targets":[65]*600}})
@R.get("/server/history/list")
async def hist(r):
    n=time.time();names=[c["f"],"Lens cap.gcode","Desk hook.gcode","Plant pot.gcode","Cable clip.gcode","Phone stand.gcode"]
    return J({"jobs":[{"filename":f,"status":c["hist"] if i==0 else "completed","print_duration":3950-i*400,"filament_used":2529+i*300,"end_time":n-(5 if i==0 else 40000*i),"exists":True,"metadata":md(c["f"])} for i,f in enumerate(names)][:int(r.query["limit"])]})
@R.get("/server/history/totals")
async def tot(r):return J({"job_totals":{"total_jobs":396,"total_print_time":2450304,"total_filament_used":3249194.8}})
@R.get("/server/files/list")
async def fl(r):return J([{"path":"timelapse_a.mp4","modified":time.time()-64000},{"path":"timelapse_a.jpg","modified":time.time()}])
@R.get("/server/files/timelapse/{f}")
async def tl(r):raise web.HTTPNotFound()
@R.get("/server/files/gcodes/{f:.*}")
async def g(r):
    f=r.match_info["f"];return web.Response(body=T,content_type="image/png") if f.endswith("png") else web.Response(text=FILES[f][1])
@R.get("/tent")
async def tent(r):
    if not c["tok"]:return web.Response(status=503)
    return web.json_response({"ok":True,"temperature":c["tt"],"humidity":c["th"],"every":5,"temperatures":[round(22+(c["tt"]-22)*min(1,i/90)+math.sin(i/6)*.2,1) for i in range(120)],"humidities":[round(52-(52-c["th"])*min(1,i/90)+math.sin(i/9)*.5,1) for i in range(120)]},headers=C)
@R.get("/webcam/")
async def wc(r):
    if c["cam"]==0:raise web.HTTPServiceUnavailable()
    if c["cam"]==2:await asyncio.sleep(60)
    if r.query.get("action")=="snapshot":
        if c["cam"]==3:raise web.HTTPNotFound()
        await asyncio.sleep(.35);q=im.copy();ImageDraw.Draw(q).text((40,70),time.strftime("%H:%M:%S"),fill="white");o=io.BytesIO();q.save(o,"JPEG");c["shots"]+=1;return web.Response(body=o.getvalue(),content_type="image/jpeg")
    x=web.StreamResponse(headers={"Content-Type":"multipart/x-mixed-replace;boundary=b"});await x.prepare(r)
    try:
        while 1:await x.write(b"--b\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n"%len(B)+B+b"\r\n");await asyncio.sleep(.3)
    except Exception:return x
a=web.Application();a.add_routes(R);web.run_app(a,port=8899,print=None)
