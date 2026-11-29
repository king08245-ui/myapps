// 명함문자 발송 서버 (Cloudflare Worker)
// 폰 앱(https://king08245-ui.github.io/myapps/card-sms/)이 이 주소의 /api/status, /api/image, /api/send 를 부른다.
// 솔라피(SOLAPI)로 문자를 보낸다. 키는 여기(Worker 비밀)에만 있고 폰 앱·공개 저장소에는 없다.
//
// Cloudflare 대시보드 → Workers → 이 Worker → 설정 → 변수 및 비밀(Variables and Secrets)에 넣을 것
//   SOLAPI_API_KEY     (비밀) 솔라피 API Key
//   SOLAPI_API_SECRET  (비밀) 솔라피 API Secret
//   SENDER             (비밀) 발신번호 — 솔라피에 등록한 내 번호, 숫자만 (예: 01012345678)
//   ACCESS_CODE        (비밀) 접속 코드 — 남이 짐작 못 할 8자 이상(한글도 됨). 폰 앱 설정에 같은 값을 넣어야 발송됨. 이 코드를 아는 사람은 내 요금으로 문자를 보낼 수 있으니 비밀번호처럼 다룰 것
//   ALLOWED_ORIGINS    (선택) 이 서버를 부를 수 있는 화면 주소, 쉼표로 구분. 기본값은 아래 DEFAULT_ORIGINS

const VERSION = "2026-11-29b";
const fails = new Map();   // 접속 코드 틀린 횟수(주소별, 이 Worker 인스턴스가 살아 있는 동안)
const SOLAPI = "https://api.solapi.com";
const DEFAULT_ORIGINS = ["https://king08245-ui.github.io", /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

function allowedOrigin(origin, env) {
  if (!origin) return null;
  const list = env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map(s => s.trim()).filter(Boolean) : DEFAULT_ORIGINS;
  return list.some(o => (o instanceof RegExp ? o.test(origin) : o === origin)) ? origin : null;
}
function cors(origin) {
  return origin ? {"Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Access-Code", "Access-Control-Max-Age": "86400"} : {};
}
const json = (obj, status, origin) => new Response(JSON.stringify(obj), {status, headers: {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(origin)}});

function sameText(a, b) {   // 길이·내용 비교 시간을 일정하게
  const x = new TextEncoder().encode(String(a)), y = new TextEncoder().encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}
async function authHeader(env) {
  const date = new Date().toISOString();
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SOLAPI_API_SECRET), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(date + salt));
  const signature = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
  return `HMAC-SHA256 apiKey=${env.SOLAPI_API_KEY}, date=${date}, salt=${salt}, signature=${signature}`;
}
async function solapi(env, method, path, body) {
  const r = await fetch(SOLAPI + path, {method, headers: {"Authorization": await authHeader(env), "Content-Type": "application/json"}, body: body ? JSON.stringify(body) : undefined});
  let j = null; try { j = await r.json(); } catch {}
  return {ok: r.ok, status: r.status, body: j || {}, parsed: !!j && typeof j === "object"};
}
function explain(code, msg) {   // 솔라피 오류를 LEE가 바로 조치할 수 있는 말로
  const s = `${code || ""} ${msg || ""}`;
  if (/3040|발신번호/.test(s)) return {error: "발신번호가 솔라피에 등록되어 있지 않아요. 솔라피 콘솔에서 발신번호를 등록하고 SENDER 값을 확인해 주세요.", fatal: true};
  if (/NotEnoughBalance|잔액|balance/i.test(s)) return {error: "솔라피 잔액이 부족해요. 충전 후 다시 보내 주세요.", fatal: true};
  if (/SignatureDoesNotMatch|InvalidAPIKey|Unauthorized|Forbidden|RequestTimeTooSkewed|ValidationError.*apiKey/i.test(s)) return {error: "솔라피 API 키가 맞지 않아요. Worker의 SOLAPI_API_KEY·SOLAPI_API_SECRET 값을 확인해 주세요.", fatal: true};
  return {error: `솔라피 오류: ${msg || code || "알 수 없는 오류"}`, fatal: false};
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = allowedOrigin(req.headers.get("Origin"), env);
    if (req.method === "OPTIONS") return new Response(null, {status: origin ? 204 : 403, headers: cors(origin)});
    if (url.pathname === "/" && req.method === "GET") return json({ok: true, name: "card-sms", version: VERSION}, 200, origin);
    if (!url.pathname.startsWith("/api/")) return json({ok: false, error: "없는 주소예요."}, 404, origin);
    if (req.headers.get("Origin") && !origin) return json({ok: false, error: "허용되지 않은 화면에서 온 요청이에요.", fatal: true}, 403, null);
    if (!env.ACCESS_CODE) return json({ok: false, error: "서버에 ACCESS_CODE 비밀 값이 없어요.", fatal: true}, 500, origin);
    if (String(env.ACCESS_CODE).length < 8) return json({ok: false, error: "서버의 ACCESS_CODE가 너무 짧아요. 8자 이상으로 바꿔 주세요.", fatal: true}, 500, origin);
    const ip = req.headers.get("CF-Connecting-IP") || "?", f = fails.get(ip), now = Date.now();
    if (f && f.n >= 10 && now - f.t < 600000) return json({ok: false, error: "접속 코드를 여러 번 틀려 10분간 잠겼어요.", fatal: true}, 429, origin);
    let given = req.headers.get("X-Access-Code") || ""; try { given = decodeURIComponent(given); } catch {}
    if (!sameText(given, env.ACCESS_CODE)) {
      if (fails.size > 5000) fails.clear();
      fails.set(ip, {n: (f && now - f.t < 600000 ? f.n : 0) + 1, t: now});
      return json({ok: false, error: "접속 코드가 맞지 않아요.", fatal: true}, 401, origin);
    }
    fails.delete(ip);
    const missing = ["SOLAPI_API_KEY", "SOLAPI_API_SECRET", "SENDER"].filter(k => !env[k]);
    const sender = String(env.SENDER || "").replace(/\D/g, "");

    try {
      if (url.pathname === "/api/status" && req.method === "GET") {
        const out = {ok: true, version: VERSION, sender: sender ? sender.slice(0, 3) + "-****-" + sender.slice(-4) : ""};
        if (missing.length) out.warning = `서버에 비밀 값이 빠졌어요: ${missing.join(", ")}`;
        else {
          const b = await solapi(env, "GET", "/cash/v1/balance");
          if (b.ok && typeof b.body.balance === "number") out.balance = b.body.balance + (typeof b.body.point === "number" ? b.body.point : 0);
          else if (!b.ok) out.warning = explain(b.body.errorCode, b.body.errorMessage).error;
        }
        return json(out, 200, origin);
      }
      if (req.method !== "POST") return json({ok: false, error: "없는 주소예요."}, 404, origin);
      if (missing.length) return json({ok: false, error: `서버에 비밀 값이 빠졌어요: ${missing.join(", ")}`, fatal: true}, 500, origin);
      let body; try { body = await req.json(); } catch { return json({ok: false, error: "요청 형식이 잘못됐어요.", fatal: true}, 400, origin); }

      if (url.pathname === "/api/image") {
        const file = String(body.file || "");
        if (!/^[A-Za-z0-9+/=]+$/.test(file) || file.length < 100) return json({ok: false, error: "이미지 데이터가 비어 있어요.", fatal: true}, 400, origin);
        if (file.length * 0.75 > 200 * 1024) return json({ok: false, error: "이미지가 200KB를 넘어요. 앱에서 이미지를 다시 골라 주세요.", fatal: true}, 400, origin);
        const r = await solapi(env, "POST", "/storage/v1/files", {file, type: "MMS", name: "card-sms.jpg"});
        if (!r.ok || !r.body.fileId) return json({ok: false, ...explain(r.body.errorCode, r.body.errorMessage || `이미지 올리기 실패 (${r.status})`)}, 502, origin);
        return json({ok: true, imageId: r.body.fileId}, 200, origin);
      }

      if (url.pathname === "/api/send") {
        const to = String(body.to || "").replace(/\D/g, ""), text = String(body.text || "");
        if (!/^01[016789]\d{7,8}$/.test(to)) return json({ok: false, error: "받는 번호가 휴대폰 번호 형식이 아니에요.", fatal: true}, 400, origin);
        if (!text.trim()) return json({ok: false, error: "문구가 비어 있어요.", fatal: true}, 400, origin);
        if (text.length > 1000) return json({ok: false, error: "문구가 너무 길어요(1000자까지).", fatal: true}, 400, origin);
        const m = {to, from: sender, text};
        if (body.subject) m.subject = String(body.subject).slice(0, 20);
        if (body.imageId) m.imageId = String(body.imageId);
        const r = await solapi(env, "POST", "/messages/v4/send-many/detail", {messages: [m], showMessageList: true});
        const failed = (r.body.failedMessageList || [])[0], okMsg = (r.body.messageList || [])[0];
        const good = r.ok && !failed && (okMsg ? okMsg.statusCode === "2000" : (r.body.groupInfo?.count?.registeredSuccess || 0) >= 1);
        if (!good) {
          // 솔라피가 알아볼 수 있는 답(JSON)으로 거절한 경우만 '접수 안 됨'이 확실하다. 그 밖(503 등)은 발송 여부를 알 수 없다
          if (!r.parsed) return json({ok: false, error: `솔라피 응답이 이상해요 (${r.status}). 문자가 나갔는지 솔라피 발송 내역에서 확인한 뒤 다시 시도해 주세요.`, fatal: true}, 502, origin);
          const e = failed ? explain(failed.statusCode, failed.statusMessage) : okMsg ? explain(okMsg.statusCode, okMsg.statusMessage) : explain(r.body.errorCode, r.body.errorMessage);
          return json({ok: false, rejected: true, ...e}, 502, origin);
        }
        return json({ok: true, type: m.imageId ? "MMS" : "TEXT", messageId: okMsg?.messageId || null, groupId: r.body.groupInfo?.groupId || null}, 200, origin);
      }
      return json({ok: false, error: "없는 주소예요."}, 404, origin);
    } catch (e) {
      // 솔라피 응답을 못 받은 경우: 발송 여부를 알 수 없으므로 앱이 자동으로 다시 보내지 않게 fatal 로 알린다
      return json({ok: false, error: "솔라피 응답을 받지 못했어요. 문자가 나갔는지 솔라피 발송 내역에서 확인한 뒤 다시 시도해 주세요.", fatal: true}, 502, origin);
    }
  }
};
