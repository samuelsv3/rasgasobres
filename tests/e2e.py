# Solo Linux, como root, con PostgreSQL 16, psycopg y playwright. Ejecutar desde la raíz.
import json,uuid,time,subprocess,sys,threading,functools,http.server,psycopg,re
B="/usr/lib/postgresql/16/bin"
subprocess.run(f"mkdir -p /tmp/pg && chown postgres /tmp/pg && su postgres -c '{B}/initdb -D /tmp/pg/d >/dev/null && {B}/pg_ctl -D /tmp/pg/d -o \"-p 5499 -k /tmp/pg\" -l /tmp/pg/log start >/dev/null'",shell=True,check=True)
db=psycopg.connect("host=/tmp/pg port=5499 user=postgres",autocommit=True)
db.execute("""create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key, email text unique, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
alter default privileges in schema public grant execute on functions to anon, authenticated;""")
for f in sorted(__import__("glob").glob("supabase/migrations/*.sql")): db.execute(open(f).read())
def call(uid,name,args,role="authenticated"):
    db.execute("select set_config('test.uid',%s,false)",(uid or "",)); db.execute(f"set role {role}")
    try:
        keys=",".join(f"{k} => %s" for k in args)
        vals=[json.dumps(v) if k=="p_cards" and name=="import_set" else v for k,v in args.items()]
        return db.execute(f"select public.{name}({keys})",vals).fetchone()[0]
    finally: db.execute("reset role")
def fails(f):
    try: f(); return False
    except psycopg.Error: return True
def signup(mail,invite):
    u=str(uuid.uuid4()); db.execute("insert into auth.users values(%s,%s,%s)",(u,mail,json.dumps({"invite":invite}))); return u
assert fails(lambda:signup("x@x.es","nada"))
db.execute("insert into app.invites(code) values('primero')"); admin=signup("a@b.es","primero")
assert fails(lambda:signup("y@x.es","primero"))
db.execute("update app.profiles set admin=true")
cards=[{"name":f"{r}{i}","img":f"https://cards.scryfall.io/{r}-{i}.png","rarity":r} for r,n in (("common",30),("uncommon",15),("rare",8),("mythic",3)) for i in range(n)]
call(admin,"import_set",{"p_code":"tst","p_name":"Ejemplo","p_cards":cards})
assert fails(lambda:call(None,"list_sets",{},"anon")) and fails(lambda:call(None,"list_sets",{}))
def pl(): 
    c=call(admin,"create_invite",{})["code"]; return signup(f"{c}@b.es",c)
for n,p in ((2,1),(4,2),(8,2)):
    us=[admin]+[pl() for _ in range(n-1)]
    assert fails(lambda:call(us[1],"create_invite",{}))
    code=call(admin,"create_room",{"p_set":"tst","p_picks":p})["code"]
    for u in us[1:]: call(u,"join_room",{"p_code":code})
    assert fails(lambda:call(pl(),"room_state",{"p_code":code}))
    call(admin,"start_room",{"p_code":code})
    while call(admin,"room_state",{"p_code":code})["status"]=="drafting":
        for u in us:
            s=call(u,"room_state",{"p_code":code})
            a={"p_code":code,"p_cards":list(range(min(p,len(s["pack"])))),"p_round":s["round"],"p_size":len(s["pack"])}
            call(u,"pick",a); assert fails(lambda:call(u,"pick",a))
    assert all(len(call(u,"room_state",{"p_code":code})["pool"])==42 for u in us)
assert len(call(admin,"sealed",{"p_set":"tst","p_packs":6})["packs"])==6
assert fails(lambda:call(admin,"sealed",{"p_set":"tst","p_packs":60}))
for _ in range(19): call(admin,"sealed",{"p_set":"tst","p_packs":1})
assert fails(lambda:call(admin,"sealed",{"p_set":"tst","p_packs":1}))
db.execute("delete from app.usage")
print("SQL OK")

# web de extremo a extremo, con Supabase simulado
from playwright.sync_api import sync_playwright
H=functools.partial(http.server.SimpleHTTPRequestHandler,directory="web")
H.func.log_message=lambda *a:None
srv=http.server.ThreadingHTTPServer(("127.0.0.1",8766),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
def supa(route):
    r=route.request; h={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*"}
    if r.method=="OPTIONS": return route.fulfill(status=200,headers=h)
    body=r.post_data_json
    def out(d,st=200): route.fulfill(status=st,headers=h,content_type="application/json",body=json.dumps(d))
    if "/auth/" in r.url: return out({"access_token":admin,"refresh_token":"r","expires_at":time.time()+3600})
    try: out(call(admin,r.url.split("/rpc/")[1],body))
    except psycopg.Error as e: out({"message":str(e)},400)
with sync_playwright() as s:
    b=s.chromium.launch(); pg=b.new_page(viewport={"width":390,"height":780}); errs=[]
    pg.on("pageerror",lambda e:errs.append(str(e)))
    pg.route("http://127.0.0.1:54321/**",supa)
    pg.route("https://cards.scryfall.io/**",lambda r:r.abort())
    pg.goto("http://127.0.0.1:8766"); pg.fill("input[type=email]","a@b.es"); pg.fill("input[type=password]","x"*12); pg.click("button.main")
    pg.click("text=Abrir sobres"); pg.click("button:text('Abrir sobre')"); pg.click("text=Girar todas"); pg.click("text=Saltar animaciones"); pg.wait_for_selector("text=Descargar .txt")
    pg.goto("http://127.0.0.1:8766"); pg.click("text=Crear sala"); pg.wait_for_selector("text=Sala de espera")
    code=pg.url.split("sala=")[1]; other=pl(); call(other,"join_room",{"p_code":code})
    pg.wait_for_selector("text=2 de 8"); pg.click("text=Empezar draft"); pg.click("button:text('Abrir sobre')")
    pg.locator(".grid .card").nth(0).click(); pg.locator(".grid .card").nth(1).click(); pg.click("text=Confirmar")
    pg.wait_for_selector("text=Esperando a 1"); assert not errs,errs
    b.close()
print("WEB OK")
