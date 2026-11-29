// worker.js 를 가짜 솔라피로 검증한다: node test.mjs
import worker from "./worker.js";
import crypto from "node:crypto";
import assert from "node:assert/strict";
const env = {SOLAPI_API_KEY: "KEY123", SOLAPI_API_SECRET: "SECRET456", SENDER: "010-9999-8888", ACCESS_CODE: "open-sesame"};
const ORIGIN = "https://king08245-ui.github.io";
let calls = [], mode = "ok";
globalThis.fetch = async (u, init) => {
  const m = /apiKey=(\S+), date=(\S+), salt=(\S+), signature=(\S+)/.exec(init.headers.Authorization);
  assert.ok(m, "Authorization 형식"); assert.equal(m[1], "KEY123");
  assert.equal(m[4], crypto.createHmac("sha256", "SECRET456").update(m[2] + m[3]).digest("hex"), "서명이 date+salt의 HMAC-SHA256 hex 여야 함");
  assert.ok(Math.abs(Date.now() - Date.parse(m[2])) < 5000, "date는 현재 시각 ISO");
  const body = init.body ? JSON.parse(init.body) : null, path = new URL(u).pathname; calls.push({path, body});
  const R = (o, s = 200) => new Response(JSON.stringify(o), {status: s});
  if (path === "/cash/v1/balance") return R({balance: 5000, point: 300});
  if (path === "/storage/v1/files") return mode === "nokey" ? R({errorCode: "SignatureDoesNotMatch", errorMessage: "bad"}, 401) : R({fileId: "ST01FZ_TEST"});
  if (path === "/messages/v4/send-many/detail") {
    if (mode === "nosender") return R({groupInfo: {count: {registeredSuccess: 0, registeredFailed: 1}}, failedMessageList: [{statusCode: "3040", statusMessage: "등록되지 않은 발신번호"}], messageList: []});
    if (mode === "nomoney") return R({errorCode: "NotEnoughBalance", errorMessage: "잔액이 부족합니다"}, 402);
    if (mode === "down") throw new Error("network");
    if (mode === "html503") return new Response("<html>503</html>", {status: 503});
    if (mode === "nofile") return R({errorCode: "FileNotFound", errorMessage: "파일을 찾을 수 없습니다"}, 404);
    return R({groupInfo: {groupId: "G1", count: {registeredSuccess: 1, registeredFailed: 0}}, failedMessageList: [], messageList: [{messageId: "M1", statusCode: "2000", statusMessage: "정상 접수"}]});
  }
  return R({}, 404);
};
let ipN = 0;
const call = async (path, {method = "GET", body, code = "open-sesame", origin = ORIGIN, e = env, ip} = {}) => {
  calls = []; ip = ip || "10.0.0." + (++ipN);
  const r = await worker.fetch(new Request("https://w.example" + path, {method, headers: {"CF-Connecting-IP": ip, ...(origin ? {Origin: origin} : {}), ...(code != null ? {"X-Access-Code": encodeURIComponent(code)} : {}), "Content-Type": "application/json"}, body: body ? JSON.stringify(body) : undefined}), e);
  return {status: r.status, j: r.status === 204 ? null : await r.json(), h: r.headers};
};
let r;
r = await call("/api/send", {method: "OPTIONS"}); assert.equal(r.status, 204); assert.equal(r.h.get("Access-Control-Allow-Origin"), ORIGIN);
r = await call("/api/status", {code: "wrong"}); assert.equal(r.status, 401); assert.equal(calls.length, 0, "코드 틀리면 솔라피를 부르지 않음");
r = await call("/api/status", {code: null}); assert.equal(r.status, 401);
r = await call("/api/status", {origin: "https://evil.example"}); assert.equal(r.status, 403); assert.equal(calls.length, 0);
r = await call("/api/status"); assert.deepEqual([r.j.ok, r.j.sender, r.j.balance], [true, "010-****-8888", 5300]);
r = await call("/api/status", {e: {ACCESS_CODE: "open-sesame"}}); assert.match(r.j.warning, /SOLAPI_API_KEY/);
r = await call("/api/image", {method: "POST", body: {file: "A".repeat(2000)}}); assert.equal(r.j.imageId, "ST01FZ_TEST"); assert.equal(calls[0].body.type, "MMS");
r = await call("/api/image", {method: "POST", body: {file: "A".repeat(300000)}}); assert.equal(r.status, 400); assert.equal(calls.length, 0);
r = await call("/api/send", {method: "POST", body: {to: "010-0011-5675", text: "안녕하세요", subject: "명함", imageId: "ST01FZ_TEST"}});
assert.deepEqual([r.j.ok, r.j.type, r.j.messageId], [true, "MMS", "M1"]);
assert.deepEqual(calls[0].body.messages[0], {to: "01000115675", from: "01099998888", text: "안녕하세요", subject: "명함", imageId: "ST01FZ_TEST"});
r = await call("/api/send", {method: "POST", body: {to: "01000115675", text: "글만"}}); assert.equal(r.j.type, "TEXT"); assert.ok(!("imageId" in calls[0].body.messages[0]));
for (const bad of ["0212345678", "0101234", "", "15881234", "010123456789"]) { r = await call("/api/send", {method: "POST", body: {to: bad, text: "x"}}); assert.equal(r.status, 400, bad); assert.equal(calls.length, 0, "잘못된 번호는 발송 안 함"); }
r = await call("/api/send", {method: "POST", body: {to: "01000115675", text: "  "}}); assert.equal(r.status, 400);
mode = "nosender"; r = await call("/api/send", {method: "POST", body: {to: "01000115675", text: "x"}}); assert.equal(r.j.ok, false); assert.match(r.j.error, /발신번호/); assert.equal(r.j.fatal, true);
mode = "nofile"; r = await call("/api/send", {method: "POST", body: {to: "01000115675", text: "x", imageId: "OLD"}}); assert.deepEqual([r.j.ok, r.j.rejected, !!r.j.fatal], [false, true, false], "확실한 거절은 재시도 가능으로 표시");
mode = "html503"; r = await call("/api/send", {method: "POST", body: {to: "01000115675", text: "x"}}); assert.equal(r.j.fatal, true); assert.ok(!r.j.rejected, "애매한 응답은 재시도 금지");
mode = "ok"; r = await call("/api/status", {code: "우리집강아지뽀삐야", e: {...env, ACCESS_CODE: "우리집강아지뽀삐야"}}); assert.equal(r.j.ok, true, "한글 접속 코드");
r = await call("/api/status", {code: "short", e: {...env, ACCESS_CODE: "short"}}); assert.equal(r.status, 500); assert.match(r.j.error, /8자/);
for (let i = 0; i < 10; i++) { r = await call("/api/status", {code: "wrong" + i, ip: "9.9.9.9"}); assert.equal(r.status, 401); }
r = await call("/api/status", {ip: "9.9.9.9"}); assert.equal(r.status, 429, "10번 틀리면 맞는 코드도 잠김");
r = await call("/api/status", {ip: "9.9.9.8"}); assert.equal(r.status, 200, "다른 주소는 영향 없음");
mode = "nomoney"; r = await call("/api/send", {method: "POST", body: {to: "01000115675", text: "x"}}); assert.match(r.j.error, /잔액/);
mode = "down"; r = await call("/api/send", {method: "POST", body: {to: "01000115675", text: "x"}}); assert.equal(r.status, 502); assert.equal(r.j.ok, false);
mode = "nokey"; r = await call("/api/image", {method: "POST", body: {file: "A".repeat(2000)}}); assert.match(r.j.error, /API 키/);
r = await call("/nothing"); assert.equal(r.status, 404);
console.log("worker 테스트 통과");
