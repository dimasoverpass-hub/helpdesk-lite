export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env, url); }
      catch (error) { console.error(error); return json({ error: "Внутренняя ошибка сервера" }, 500); }
    }
    return env.ASSETS.fetch(request);
  }
};

const STATUSES = ["Новое", "В работе", "Решено"];
const PRIORITIES = ["Низкий", "Средний", "Высокий"];
const SESSION_DAYS = 7;
// Cloudflare Workers production PBKDF2 limit: 100,000 iterations.
const ITERATIONS = 100000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers
  }});
}
function validEmail(v) { return typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }
function bytesToHex(bytes) { return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2,"0")).join(""); }
function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
async function sha256(value) { return bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))); }
async function passwordHash(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/.{2}/g), x => parseInt(x,16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name:"PBKDF2", salt, iterations:ITERATIONS, hash:"SHA-256" }, key, 256);
  return bytesToHex(bits);
}
function cookieValue(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const part = raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
  return part ? decodeURIComponent(part.slice(name.length+1)) : "";
}
function cookieHeader(value, maxAge) {
  return `hd_session=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
function clearCookie() { return "hd_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"; }
function sameOrigin(request, url) {
  const origin = request.headers.get("Origin");
  return !origin || origin === url.origin;
}
async function currentUser(request, env) {
  const token = cookieValue(request,"hd_session");
  if (!token) return null;
  const row = await env.DB.prepare(`SELECT u.id,u.email,u.name,u.role
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at > ?`).bind(await sha256(token), new Date().toISOString()).first();
  return row || null;
}
async function requireUser(request, env) {
  const user = await currentUser(request,env);
  return user || false;
}
async function requireAdmin(request, env) {
  const user = await currentUser(request,env);
  return user?.role === "admin" ? user : false;
}
async function handleApi(request, env, url) {
  const path = url.pathname;
  if (["POST","PATCH","DELETE"].includes(request.method) && !sameOrigin(request,url))
    return json({error:"Недопустимый источник запроса"},403);

  if (request.method === "GET" && path === "/api/health") {
    const row = await env.DB.prepare("SELECT 1 AS ok").first();
    return json({status:row?.ok===1?"ok":"error"});
  }

  if (request.method === "POST" && path === "/api/setup") {
    if (!env.SETUP_SECRET) return json({error:"Первоначальная настройка отключена. Добавьте SETUP_SECRET в Secrets Worker."},503);
    const body = await request.json().catch(()=>null);
    if (!body || request.headers.get("X-Setup-Secret") !== env.SETUP_SECRET) return json({error:"Неверный ключ настройки"},403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM users").first();
    if (count.total > 0) return json({error:"Администратор уже создан"},409);
    if (typeof body.name!=="string" || body.name.trim().length<2 || !validEmail(body.email) ||
        typeof body.password!=="string" || body.password.length<12 || body.password.length>128)
      return json({error:"Укажите имя, корректный email и пароль длиной не менее 12 символов"},400);
    const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await passwordHash(body.password,salt);
    await env.DB.prepare("INSERT INTO users (email,name,password_hash,password_salt,role,created_at) VALUES (?,?,?,?,?,?)")
      .bind(body.email.trim().toLowerCase(),body.name.trim(),hash,salt,"admin",new Date().toISOString()).run();
    return json({ok:true,message:"Администратор создан. Теперь войдите через страницу входа."},201);
  }

  if (request.method === "POST" && path === "/api/auth/login") {
    const body = await request.json().catch(()=>null);
    if (!body || !validEmail(body.email) || typeof body.password!=="string") return json({error:"Введите email и пароль"},400);
    const user = await env.DB.prepare("SELECT * FROM users WHERE email=?").bind(body.email.trim().toLowerCase()).first();
    const salt = user?.password_salt || "00000000000000000000000000000000";
    const candidate = await passwordHash(body.password,salt);
    if (!user || candidate !== user.password_hash) return json({error:"Неверный email или пароль"},401);
    const token = randomToken();
    const expires = new Date(Date.now()+SESSION_DAYS*86400000).toISOString();
    await env.DB.prepare("INSERT INTO sessions (user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?)")
      .bind(user.id,await sha256(token),expires,new Date().toISOString()).run();
    await env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(new Date().toISOString()).run();
    return json({ok:true,user:{id:user.id,name:user.name,email:user.email,role:user.role}},200,{"Set-Cookie":cookieHeader(token,SESSION_DAYS*86400)});
  }

  if (request.method === "POST" && path === "/api/auth/logout") {
    const token = cookieValue(request,"hd_session");
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
    return json({ok:true},200,{"Set-Cookie":clearCookie()});
  }

  if (request.method === "GET" && path === "/api/auth/me") {
    const user = await currentUser(request,env);
    return user ? json({authenticated:true,user}) : json({authenticated:false},401);
  }

  if (request.method === "POST" && path === "/api/tickets") {
    const body = await request.json().catch(()=>null);
    // Quietly discard automated submissions that fill the hidden honeypot field.
    if (body && typeof body.website === "string" && body.website.trim()) return json({ok:true},201);
    if (!body || typeof body.name!=="string" || body.name.trim().length<2 || body.name.length>100 ||
        !validEmail(body.email) || typeof body.subject!=="string" || body.subject.trim().length<3 ||
        body.subject.length>180 || typeof body.message!=="string" || body.message.trim().length<10 ||
        body.message.length>5000 || !PRIORITIES.includes(body.priority || "Средний"))
      return json({error:"Проверьте заполнение полей"},400);
    const result = await env.DB.prepare("INSERT INTO tickets (name,email,subject,message,status,priority,created_at) VALUES (?,?,?,?,?,?,?)")
      .bind(body.name.trim(),body.email.trim().toLowerCase(),body.subject.trim(),body.message.trim(),"Новое",body.priority||"Средний",new Date().toISOString()).run();
    const ticket = await env.DB.prepare("SELECT id, name, subject, status, created_at FROM tickets WHERE id=?").bind(result.meta.last_row_id).first();
    return json(ticket,201);
  }

  if (path === "/api/stats" || path === "/api/tickets" || /^\/api\/tickets\/\d+$/.test(path) || path === "/api/users" || /^\/api\/tickets\/\d+\/messages$/.test(path)) {
    const user = await requireUser(request,env);
    if (!user) return json({error:"Требуется вход"},401);

    if (request.method==="GET" && /^\/api\/tickets\/\d+\/messages$/.test(path)) {
      const ticketId=Number(path.split("/")[3]);
      const exists=await env.DB.prepare("SELECT id FROM tickets WHERE id=?").bind(ticketId).first();
      if(!exists)return json({error:"Обращение не найдено"},404);
      const result=await env.DB.prepare(`SELECT id,ticket_id,author_name,author_role,body,created_at
        FROM ticket_messages WHERE ticket_id=? ORDER BY created_at ASC,id ASC`).bind(ticketId).all();
      return json(result.results||[]);
    }
    if (request.method==="POST" && /^\/api\/tickets\/\d+\/messages$/.test(path)) {
      if(!["admin","operator"].includes(user.role))return json({error:"Недостаточно прав"},403);
      const ticketId=Number(path.split("/")[3]),body=await request.json().catch(()=>null);
      if(!body||typeof body.body!=="string"||!body.body.trim()||body.body.trim().length>5000)
        return json({error:"Введите ответ (до 5000 символов)"},400);
      const exists=await env.DB.prepare("SELECT id FROM tickets WHERE id=?").bind(ticketId).first();
      if(!exists)return json({error:"Обращение не найдено"},404);
      const createdAt=new Date().toISOString();
      const result=await env.DB.prepare(`INSERT INTO ticket_messages
        (ticket_id,author_user_id,author_name,author_role,body,created_at) VALUES (?,?,?,?,?,?)`)
        .bind(ticketId,user.id,user.name,user.role,body.body.trim(),createdAt).run();
      await env.DB.prepare("UPDATE tickets SET status='В работе' WHERE id=? AND status='Новое'").bind(ticketId).run();
      return json({id:result.meta.last_row_id,ticket_id:ticketId,author_name:user.name,author_role:user.role,body:body.body.trim(),created_at:createdAt},201);
    }

    if (request.method==="GET" && path==="/api/stats") {
      const row=await env.DB.prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN status='Новое' THEN 1 ELSE 0 END) AS new,
        SUM(CASE WHEN status='В работе' THEN 1 ELSE 0 END) AS in_progress,
        SUM(CASE WHEN status='Решено' THEN 1 ELSE 0 END) AS resolved FROM tickets`).first();
      return json({total:row.total||0,new:row.new||0,in_progress:row.in_progress||0,resolved:row.resolved||0});
    }
    if (request.method==="GET" && path==="/api/tickets") {
      const q=(url.searchParams.get("q")||"").trim(), status=url.searchParams.get("status")||"";
      let sql="SELECT id,name,email,subject,message,status,priority,created_at FROM tickets";
      const clauses=[],values=[];
      if(q){clauses.push("(name LIKE ? OR email LIKE ? OR subject LIKE ?)");const term="%"+q+"%";values.push(term,term,term);}
      if(STATUSES.includes(status)){clauses.push("status=?");values.push(status);}
      if(clauses.length)sql+=" WHERE "+clauses.join(" AND ");
      sql+=" ORDER BY created_at DESC,id DESC LIMIT 250";
      const result=await env.DB.prepare(sql).bind(...values).all();
      return json(result.results||[]);
    }
    if (request.method==="GET" && /^\/api\/tickets\/\d+$/.test(path)) {
      const id=Number(path.split("/").pop());
      const ticket=await env.DB.prepare("SELECT * FROM tickets WHERE id=?").bind(id).first();
      return ticket?json(ticket):json({error:"Обращение не найдено"},404);
    }
    if (request.method==="PATCH" && /^\/api\/tickets\/\d+$/.test(path)) {
      if (!["admin","operator"].includes(user.role)) return json({error:"Недостаточно прав"},403);
      const id=Number(path.split("/").pop()),body=await request.json().catch(()=>null);
      if(!body||!STATUSES.includes(body.status)||!PRIORITIES.includes(body.priority))return json({error:"Некорректные статус или приоритет"},400);
      const result=await env.DB.prepare("UPDATE tickets SET status=?,priority=? WHERE id=?").bind(body.status,body.priority,id).run();
      if(!result.meta.changes)return json({error:"Обращение не найдено"},404);
      return json(await env.DB.prepare("SELECT * FROM tickets WHERE id=?").bind(id).first());
    }
    if (request.method==="GET" && path==="/api/users") {
      if(user.role!=="admin")return json({error:"Недостаточно прав"},403);
      const result=await env.DB.prepare("SELECT id,name,email,role,created_at FROM users ORDER BY id").all();
      return json(result.results||[]);
    }
    if (request.method==="POST" && path==="/api/users") {
      if(user.role!=="admin")return json({error:"Недостаточно прав"},403);
      const body=await request.json().catch(()=>null);
      if(!body||typeof body.name!=="string"||body.name.trim().length<2||!validEmail(body.email)||
        typeof body.password!=="string"||body.password.length<12||!["admin","operator"].includes(body.role))
        return json({error:"Проверьте имя, email, роль и пароль (минимум 12 символов)"},400);
      const salt=bytesToHex(crypto.getRandomValues(new Uint8Array(16))),hash=await passwordHash(body.password,salt);
      try{
        await env.DB.prepare("INSERT INTO users (email,name,password_hash,password_salt,role,created_at) VALUES (?,?,?,?,?,?)")
          .bind(body.email.trim().toLowerCase(),body.name.trim(),hash,salt,body.role,new Date().toISOString()).run();
      }catch{return json({error:"Пользователь с таким email уже существует"},409);}
      return json({ok:true},201);
    }
  }
  return json({error:"Маршрут не найден"},404);
}
