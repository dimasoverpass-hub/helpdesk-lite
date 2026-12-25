export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env, url); }
      catch (error) {
        console.error(error);
        return json({ error: "Внутренняя ошибка сервера" }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  }
};

const STATUSES = ["Новое", "В работе", "Решено"];
const PRIORITIES = ["Низкий", "Средний", "Высокий"];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function validEmail(value) {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function handleApi(request, env, url) {
  const path = url.pathname;
  if (request.method === "GET" && path === "/api/health") {
    const row = await env.DB.prepare("SELECT 1 AS ok").first();
    return json({ status: row?.ok === 1 ? "ok" : "error" });
  }

  if (request.method === "GET" && path === "/api/stats") {
    const row = await env.DB.prepare(`
      SELECT COUNT(*) AS total,
      SUM(CASE WHEN status = 'Новое' THEN 1 ELSE 0 END) AS new,
      SUM(CASE WHEN status = 'В работе' THEN 1 ELSE 0 END) AS in_progress,
      SUM(CASE WHEN status = 'Решено' THEN 1 ELSE 0 END) AS resolved
      FROM tickets
    `).first();
    return json({ total: row.total || 0, new: row.new || 0, in_progress: row.in_progress || 0, resolved: row.resolved || 0 });
  }

  if (request.method === "GET" && path === "/api/tickets") {
    const q = (url.searchParams.get("q") || "").trim();
    const status = url.searchParams.get("status") || "";
    let sql = "SELECT id, name, email, subject, message, status, priority, created_at FROM tickets";
    const clauses = [];
    const values = [];
    if (q) {
      clauses.push("(name LIKE ? OR email LIKE ? OR subject LIKE ?)");
      const term = `%${q}%`;
      values.push(term, term, term);
    }
    if (STATUSES.includes(status)) { clauses.push("status = ?"); values.push(status); }
    if (clauses.length) sql += " WHERE " + clauses.join(" AND ");
    sql += " ORDER BY created_at DESC, id DESC LIMIT 250";
    const result = await env.DB.prepare(sql).bind(...values).all();
    return json(result.results || []);
  }

  if (request.method === "POST" && path === "/api/tickets") {
    const body = await request.json().catch(() => null);
    if (!body || typeof body.name !== "string" || body.name.trim().length < 2 || body.name.length > 100 ||
        !validEmail(body.email) || typeof body.subject !== "string" || body.subject.trim().length < 3 ||
        body.subject.length > 180 || typeof body.message !== "string" || body.message.trim().length < 10 ||
        body.message.length > 5000 || !PRIORITIES.includes(body.priority || "Средний")) {
      return json({ error: "Проверьте заполнение полей" }, 400);
    }
    const result = await env.DB.prepare(
      "INSERT INTO tickets (name,email,subject,message,status,priority,created_at) VALUES (?,?,?,?,?,?,?)"
    ).bind(body.name.trim(), body.email.trim(), body.subject.trim(), body.message.trim(), "Новое", body.priority || "Средний", new Date().toISOString()).run();
    const id = result.meta.last_row_id;
    const ticket = await env.DB.prepare("SELECT * FROM tickets WHERE id = ?").bind(id).first();
    return json(ticket, 201);
  }

  const match = path.match(/^\/api\/tickets\/(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    if (request.method === "GET") {
      const ticket = await env.DB.prepare("SELECT * FROM tickets WHERE id = ?").bind(id).first();
      return ticket ? json(ticket) : json({ error: "Обращение не найдено" }, 404);
    }
    if (request.method === "PATCH") {
      const body = await request.json().catch(() => null);
      if (!body || !STATUSES.includes(body.status) || !PRIORITIES.includes(body.priority)) return json({ error: "Некорректные статус или приоритет" }, 400);
      const result = await env.DB.prepare("UPDATE tickets SET status = ?, priority = ? WHERE id = ?").bind(body.status, body.priority, id).run();
      if (!result.meta.changes) return json({ error: "Обращение не найдено" }, 404);
      return json(await env.DB.prepare("SELECT * FROM tickets WHERE id = ?").bind(id).first());
    }
  }
  return json({ error: "Маршрут не найден" }, 404);
}
