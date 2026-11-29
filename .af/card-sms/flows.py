import json, re, tempfile, os
from PIL import Image

SRV = "https://mock-card.workers.dev"


def mock(page, send=None, image=None, status=None):
    """가짜 발송 서버. calls 에 (경로, 본문, 접속코드) 를 쌓는다."""
    calls = []
    H = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type,X-Access-Code", "Access-Control-Allow-Methods": "GET,POST,OPTIONS"}

    def handle(route):
        req = route.request
        if req.method == "OPTIONS":
            return route.fulfill(status=204, headers=H)
        path = "/" + req.url.split("/", 3)[3]
        body = json.loads(req.post_data) if req.post_data else None
        calls.append((path, body, req.headers.get("x-access-code")))
        n = sum(1 for c in calls if c[0] == path)
        fn = {"/api/send": send, "/api/image": image, "/api/status": status}.get(path)
        st, out = fn(n, body) if fn else (200, {"/api/send": {"ok": True, "type": "MMS" if (body or {}).get("imageId") else "TEXT", "messageId": "M1"},
                                               "/api/image": {"ok": True, "imageId": f"IMG{n}"},
                                               "/api/status": {"ok": True, "sender": "010-****-8888", "balance": 5300}}[path])
        route.fulfill(status=st, headers={**H, "Content-Type": "application/json"}, body=json.dumps(out))
    page.route(SRV + "/**", handle)
    return calls


def open_srv(page):
    page.evaluate("document.getElementById('srvBox').open = true")


SHARE_STUB = """
window.__shared = []; window.__copied = [];
navigator.canShare = d => !!(d && d.files && d.files.length);
navigator.share = async d => { if (window.__shareFail) { const e = new Error('x'); e.name = window.__shareFail; throw e; } window.__shared.push({text: d.text, name: d.files[0].name, type: d.files[0].type, size: d.files[0].size}); };
Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: async t => { window.__copied.push(t); }, readText: async () => ''}});
0"""


def set_body(page):
    page.click("#viewBtn"); page.fill("#tb-0", "안녕하세요. 명함 남깁니다."); page.click("#viewBtn")


def connect(page, with_image=True):
    page.click("#viewBtn")
    page.fill("#tb-0", "안녕하세요. 빛나는청소입니다.\n에어컨·건물 청소 문의 환영합니다.")
    page.fill("#ts-0", "빛나는청소 명함")
    open_srv(page)
    page.fill("#srvUrl", SRV + "/")
    page.fill("#srvCode", "open-sesame")
    if with_image:
        p = os.path.join(tempfile.mkdtemp(), "card.png")
        im = Image.effect_noise((2400, 1500), 80).convert("RGB")   # 일부러 크고 압축이 안 되는 사진
        im.save(p)
        page.set_input_files("#imgFile", p)
        page.wait_for_function("document.getElementById('setThumb').hidden === false")
        size = page.evaluate("state.image.thumb.length * 0.75")
        assert size < 200 * 1024, f"이미지가 200KB 이하로 줄어야 함: {size}"
        dims = page.evaluate("new Promise(r => { const i = new Image(); i.onload = () => r([i.naturalWidth, i.naturalHeight]); i.src = state.image.thumb; })")
        assert dims[0] <= 1500 and dims[1] <= 1440, f"이미지 크기 규격 초과: {dims}"
    page.click("#viewBtn")


def flow_번호변환(page, shot):
    cases = {
        "010 공공11 567오": ["01000115675"],
        "공일공-1234-오육칠팔": ["01012345678"],
        "010.1234.5678": ["01012345678"],
        "０１０ １２３４ ５６７８": ["01012345678"],
        "+82 10-1234-5678": ["01012345678"],
        "연락처 010 2222 3333 또는 010-4444-5555 입니다": ["01022223333", "01044445555"],
        "영일영 구팔칠육 오사삼이 이요": ["01098765432"],
        "0①0-②③④⑤-⑥⑦⑧⑨": ["01023456789"],
        "명함 부탁드려요 공1공 빵빵칠칠 3삼3삼": ["01000773333"],
        "문의는 o1o 5555 6666": ["01055556666"],
        "011-234-5678": ["0112345678"],
        "사장님 이쪽으로 010 7777 8888 오후에": ["01077778888"],
        "0️⃣1️⃣0️⃣ 1111 2222": ["01011112222"],
    }
    for text, want in cases.items():
        got = page.evaluate("t => parseNumbers(t).found", text)
        assert got == want, f"'{text}' → {got} (기대 {want})"
    tricky = {   # 앞뒤 숫자·글자가 번호에 섞이면 안 된다(엉뚱한 사람에게 발송되는 사고)
        "영업시간 09:00~18:00 010-1234-5678": ["01012345678"],
        "12/01 010-1234-5678": ["01012345678"],
        "2026.01.17 010-1234-5678": ["01012345678"],
        "01. 010-1234-5678": ["01012345678"],
        "10:10 010-1234-5678": ["01012345678"],
        "02-2010-1234 / 010-1234-5678": ["01012345678"],
        "010-1234-5678 2명": ["01012345678"],
        "011-234-5678 이요": ["0112345678"],
        "010-1234-567 010-2222-3333": ["01022223333"],
        "010ㅡ1234ㅡ5678": ["01012345678"],
        "010−1234−5678": ["01012345678"],
        "010=1234=5678": ["01012345678"],
        "0l0 1234 5678": ["01012345678"],
        "ㅇ1ㅇ 1234 5678": ["01012345678"],
        "01012345678": ["01012345678"],
        "+821012345678": ["01012345678"],
        "공 일 공 일 이 삼 사 오 육 칠 팔": ["01012345678"],
        "010 12 34 56 78": ["01012345678"],
        "https://cafe.example/1701012345678": [],
        "010 1234 567 오후에 연락주세요": [],
        "010-1234-567 이요": [],
        "010-12**-5678 34": [],
        "010 1234 567": [], "안녕하세요 명함 주세요": [], "02-123-4567": [], "1588-1234": [], "": [],
    }
    for text, want in tricky.items():
        got = page.evaluate("t => parseNumbers(t).found", text)
        assert got == want, f"'{text}' → {got} (기대 {want})"
    assert page.evaluate("parseNumbers('010-1234-567 010-2222-3333').odd") == ["010 1234 567"]
    page.fill("#src", "010-1234-567 010-2222-3333")
    assert page.inner_text(".num b") == "010-2222-3333" and "자리 수가 맞지 않아요" in page.inner_text("#nums"), "읽지 못한 번호가 있으면 함께 알려야 함"
    page.fill("#src", "010 공공11 567오")
    assert page.inner_text(".num b") == "010-0011-5675"
    assert "새 번호" in page.inner_text(".num")
    shot("번호변환")
    page.fill("#src", "010 1234 567")
    assert "자리 수가 맞지 않아요" in page.inner_text("#nums")
    assert page.is_disabled("#sendBtn"), "자리 수가 안 맞으면 보내기 버튼이 막혀야 함"
    shot("자리수경고", store=False)
    page.click("#clearBtn")
    assert page.input_value("#src") == "" and page.inner_text("#nums").strip() == ""


def flow_빈상태(page, shot):
    assert page.is_disabled("#sendBtn")
    assert "번호를 붙여넣어" in page.inner_text("#sendBtn")
    assert "아직 보낸 번호가 없어요" in page.inner_text("#hist")
    hint = page.inner_text("#setupHint")
    assert "문구" in hint and "이미지" in hint and "서버" not in hint, "서버 연결은 선택 사항이라 할 일에 넣지 않음"
    shot("빈상태", store=False)


def flow_서버발송(page, shot):
    calls = mock(page)
    connect(page)
    assert page.is_hidden("#setupHint"), "설정을 모두 마치면 안내가 사라져야 함"
    page.fill("#src", "명함 남겨주세요 010 공공11 567오")
    assert page.inner_text("#sendBtn") == "010-0011-5675 보내기"
    assert "이미지" in page.inner_text("#barHint")
    shot("보내기전")
    page.click("#sendBtn")
    page.wait_for_selector("#doneMsg:not([hidden])")
    assert "010-0011-5675 발송 접수됨 (이미지 문자)" in page.inner_text("#doneMsg")
    assert [c[0] for c in calls] == ["/api/image", "/api/send"], calls
    assert calls[0][1]["file"] and calls[0][2] == "open-sesame"
    sent = calls[1][1]
    assert sent == {"to": "01000115675", "text": "안녕하세요. 빛나는청소입니다.\n에어컨·건물 청소 문의 환영합니다.", "subject": "빛나는청소 명함", "imageId": "IMG1"}, sent
    assert page.input_value("#src") == "", "보낸 뒤 입력칸이 비워져야 함"
    assert page.is_disabled("#sendBtn")
    assert "010-0011-5675" in page.inner_text("#hist")
    shot("발송완료")
    # 두 번째 번호: 이미지는 다시 올리지 않는다
    page.fill("#src", "010-2222-3333")
    page.wait_for_selector("#sendBtn:not([disabled])")
    page.click("#sendBtn")
    page.wait_for_function("document.getElementById('doneMsg').textContent.includes('2222')")
    assert [c[0] for c in calls] == ["/api/image", "/api/send", "/api/send"]
    assert calls[2][1]["imageId"] == "IMG1"
    # 새로고침 후 유지 + 이미 보낸 번호는 확인을 받는다
    page.reload()
    assert "010-0011-5675" in page.inner_text("#hist") and "010-2222-3333" in page.inner_text("#hist")
    page.fill("#src", "010 0011 5675")
    assert "보냄" in page.inner_text(".num")
    assert "다시 보내기" in page.inner_text("#sendBtn")
    page.click("#sendBtn")
    page.wait_for_selector("#dlg[open]")
    assert "이미 보냈어요" in page.inner_text("#dlgMsg")
    shot("중복확인", store=False)
    page.click("#dlgNo")
    page.wait_for_timeout(300)
    assert len(calls) == 3, "취소하면 발송하지 않아야 함"
    page.click("#sendBtn")
    page.click("#dlgYes")
    page.wait_for_selector("#doneMsg:not([hidden])")
    assert len(calls) == 4 and calls[3][0] == "/api/send"
    assert page.locator("#hist li").count() == 2, "같은 번호는 기록이 한 줄이어야 함"


def flow_두번누름방지(page, shot):
    calls = mock(page)
    connect(page, with_image=False)
    page.fill("#src", "01012345678")
    page.evaluate("document.getElementById('sendBtn').click(); document.getElementById('sendBtn').click();")
    page.wait_for_selector("#doneMsg:not([hidden])")
    assert "(문자)" in page.inner_text("#doneMsg")
    assert [c[0] for c in calls] == ["/api/send"], f"연달아 눌러도 한 번만 보내야 함: {calls}"
    assert "imageId" not in calls[0][1]


def flow_발송실패(page, shot):
    calls = mock(page, send=lambda n, b: (502, {"ok": False, "error": "솔라피 잔액이 부족해요. 충전 후 다시 보내 주세요.", "fatal": True}))
    connect(page)
    page.fill("#src", "010 9999 0000")
    page.click("#sendBtn")
    page.wait_for_selector("#failMsg:not([hidden])")
    assert "잔액이 부족" in page.inner_text("#failMsg")
    assert [c[0] for c in calls] == ["/api/image", "/api/send"], "치명적 오류는 재시도하지 않아야 함"
    assert "아직 보낸 번호가 없어요" in page.inner_text("#hist"), "실패한 번호는 기록되면 안 됨"
    assert page.input_value("#src") == "010 9999 0000", "실패하면 번호가 그대로 남아야 함"
    assert page.inner_text("#sendBtn") == "010-9999-0000 보내기"
    shot("발송실패", store=False)


def flow_이미지재업로드(page, shot):
    calls = mock(page, send=lambda n, b: (502, {"ok": False, "rejected": True, "error": "솔라피 오류: 파일을 찾을 수 없음"}) if n == 1 else (200, {"ok": True, "type": "MMS", "messageId": "M2"}))
    connect(page)
    page.fill("#src", "010 3333 4444")
    page.click("#sendBtn")
    page.wait_for_selector("#doneMsg:not([hidden])")
    assert [c[0] for c in calls] == ["/api/image", "/api/send", "/api/image", "/api/send"], calls
    assert calls[3][1]["imageId"] == "IMG2"
    assert page.evaluate("state.image.id") == "IMG2"


def flow_접속코드오류(page, shot):
    calls = mock(page, send=lambda n, b: (401, {"ok": False, "error": "접속 코드가 맞지 않아요.", "fatal": True}),
                 status=lambda n, b: (401, {"ok": False, "error": "접속 코드가 맞지 않아요.", "fatal": True}))
    connect(page, with_image=False)
    page.click("#viewBtn")
    page.click("#checkBtn")
    page.wait_for_function("document.getElementById('srvInfo').textContent.includes('연결 실패')")
    assert "접속 코드가 맞지 않아요" in page.inner_text("#srvInfo")
    page.click("#viewBtn")
    page.fill("#src", "01055556666")
    page.click("#sendBtn")
    page.wait_for_selector("#failMsg:not([hidden])")
    assert "접속 코드" in page.inner_text("#failMsg")


def flow_연결확인(page, shot):
    mock(page)
    page.click("#viewBtn")
    open_srv(page)
    page.click("#checkBtn")
    assert "모두 넣어" in page.inner_text("#srvInfo")
    page.fill("#srvUrl", "mock-card.workers.dev")
    page.fill("#srvCode", "open-sesame")
    page.click("#checkBtn")
    assert "https://" in page.inner_text("#srvInfo")
    page.fill("#srvUrl", SRV)
    page.click("#checkBtn")
    page.wait_for_function("document.getElementById('srvInfo').textContent.includes('연결됨')")
    assert "010-****-8888" in page.inner_text("#srvInfo") and "5,300원" in page.inner_text("#srvInfo")
    shot("설정")
    page.reload()
    page.click("#viewBtn")
    assert page.input_value("#srvUrl") == SRV and page.input_value("#srvCode") == "open-sesame"


def flow_서버없으면_문자창(page, shot):
    page.evaluate("window.__opened = []; window.__openUrl = u => { window.__opened.push(u); }; 0")
    page.fill("#src", "010 5555 6666"); page.click("#sendBtn")
    page.wait_for_selector("#toast:not([hidden])")
    assert "예시 문구" in page.inner_text("#toast") and page.evaluate("window.__opened.length") == 0, "안내용 예시 문구는 발송되면 안 됨"
    set_body(page)
    page.evaluate("window.__opened = []; window.__openUrl = u => { window.__opened.push(u); }; 0")
    page.fill("#src", "010 공공11 567오")
    assert page.inner_text("#sendBtn") == "010-0011-5675 문자창 열기"
    page.click("#sendBtn")
    page.wait_for_function("window.__opened.length === 1")
    u = page.evaluate("window.__opened[0]")
    assert re.match(r"^sms:01000115675[?&]body=%EC%95%88%EB%85%95", u), u
    assert page.evaluate("window.__opened.length") == 1
    page.wait_for_timeout(700)
    assert "문자창" in page.inner_text("#hist")
    page.reload()
    assert "010-0011-5675" in page.inner_text("#hist")


def flow_문구관리(page, shot):
    page.click("#viewBtn")
    page.fill("#tn-0", "에어컨")
    page.fill("#tb-0", "에어컨 청소 명함입니다.")
    page.click("#addTplBtn")
    page.fill("#tn-1", "건물청소")
    long_text = "건물 계단 청소 안내 " * 80
    page.fill("#tb-1", long_text)
    assert len(page.input_value("#tb-1")) <= 1000, "문구는 1000자까지"
    page.click("#viewBtn")
    assert page.locator(".chip").count() == 2
    assert "에어컨 청소 명함" in page.inner_text("#preview")
    page.click(".chip >> text=건물청소")
    assert "건물 계단 청소" in page.inner_text("#preview")
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), "긴 문구에서 가로 스크롤이 생기면 안 됨"
    shot("문구선택")
    page.reload()
    assert page.get_attribute(".chip[aria-pressed=true]", "data-tpl") and "건물청소" in page.inner_text(".chip[aria-pressed=true]")
    page.click("#viewBtn")
    page.click("[data-deltpl] >> nth=1")
    page.click("#dlgYes")
    assert page.locator(".tpl").count() == 1
    page.click("#viewBtn")
    assert page.is_hidden("#chips") and "에어컨 청소 명함" in page.inner_text("#preview")
    # 빈 문구는 보내지 않는다
    page.click("#viewBtn"); page.fill("#tb-0", "   "); page.click("#viewBtn")
    page.evaluate("window.__opened = []; window.__openUrl = u => { window.__opened.push(u); }; 0")
    page.fill("#src", "01012345678"); page.click("#sendBtn")
    page.wait_for_selector("#toast:not([hidden])")
    assert "문구가 비어" in page.inner_text("#toast") and page.evaluate("window.__opened.length") == 0


def flow_여러번호와_기록삭제(page, shot):
    set_body(page)
    page.evaluate("window.__opened = []; window.__openUrl = u => { window.__opened.push(u); }; 0")
    page.fill("#src", "1번 010 1111 2222 / 2번 공일공 삼삼삼삼 사사사사")
    assert page.locator(".num").count() == 2
    assert page.get_attribute(".num >> nth=0", "aria-pressed") == "true"
    page.click(".num >> nth=1")
    assert "010-3333-4444" in page.inner_text("#sendBtn")
    shot("여러번호", store=False)
    page.click("#sendBtn")
    page.wait_for_timeout(700)
    assert page.get_attribute(".num >> nth=0", "aria-pressed") == "true" and "010-1111-2222" in page.inner_text("#sendBtn"), "보낸 뒤 남은 새 번호로 넘어가야 함"
    page.click("#sendBtn")
    page.wait_for_timeout(700)
    assert page.locator("#hist li").count() == 2
    page.click("#hist [data-del] >> nth=0")
    page.click("#dlgYes")
    assert page.locator("#hist [data-del]").count() == 1
    page.click("#clearHistBtn")
    page.click("#dlgYes")
    assert "아직 보낸 번호가 없어요" in page.inner_text("#hist")
    page.reload()
    assert "아직 보낸 번호가 없어요" in page.inner_text("#hist")


def flow_공유로_열기(page, shot):
    page.goto(page.url.split("?")[0] + "?text=" + "명함%20남겨주세요%20010%20공공11%20567오")
    assert page.inner_text(".num b") == "010-0011-5675"
    assert "?" not in page.url, "주소의 공유 내용은 지워져야 함(새로고침 때 다시 채워지지 않게)"


def flow_백업(page, shot):
    page.click("#viewBtn")
    page.fill("#tb-0", "백업 전 문구")
    d = tempfile.mkdtemp()
    bad = os.path.join(d, "bad.json"); open(bad, "w").write('{"app":"other","data":{}}')
    page.set_input_files("#importFile", bad)
    page.wait_for_selector("#toast:not([hidden])")
    assert "백업 파일이 아니거나" in page.inner_text("#toast")
    good = os.path.join(d, "good.json")
    json.dump({"app": "card-sms:v1", "at": "2026-11-29T00:00:00Z", "data": {"templates": [{"id": "a", "name": "복원", "subject": "", "body": "복원된 문구"}], "activeId": "a",
               "image": None, "server": {"url": "https://x.workers.dev/", "code": "c"}, "history": [{"num": "01012345678", "at": "2026-11-28T03:00:00Z", "tpl": "복원"}, {"num": "bad"}]}}, open(good, "w"))
    page.set_input_files("#importFile", good)
    page.click("#dlgYes")
    assert page.input_value("#tb-0") == "복원된 문구" and page.input_value("#srvUrl") == "https://x.workers.dev"
    page.reload()
    assert "010-1234-5678" in page.inner_text("#hist") and page.locator("#hist li").count() == 1
    # 저장 값이 깨져 있어도 앱이 열린다
    page.evaluate("localStorage.setItem('card-sms:v1', '{\"templates\":\"x\",\"history\":5}')")
    page.reload()
    assert "번호를 붙여넣어" in page.inner_text("#sendBtn") and "안녕하세요" in page.inner_text("#preview")


def flow_여러번호_서버발송(page, shot):
    calls = mock(page)
    connect(page, with_image=False)
    page.fill("#src", "010 1111 2222, 010 3333 4444")
    page.click("#sendBtn")
    page.wait_for_function("document.getElementById('sendBtn').textContent.includes('3333')")
    assert "010 3333 4444" in page.input_value("#src"), "남은 번호가 있으면 입력칸을 비우지 않아야 함"
    assert "010-1111-2222 발송 접수됨" in page.inner_text("#doneMsg")
    assert page.is_disabled("#sendBtn"), "보낸 직후에는 잠깐 잠겨서 연달아 눌러도 다음 번호가 나가지 않아야 함"
    page.evaluate("document.getElementById('sendBtn').click()")
    page.wait_for_timeout(300)
    assert len(calls) == 1
    page.wait_for_selector("#sendBtn:not([disabled])")
    page.click("#sendBtn")
    page.wait_for_function("document.getElementById('src').value === ''")
    assert [c[1]["to"] for c in calls] == ["01011112222", "01033334444"]


def flow_응답없음은_재시도안함(page, shot):
    calls = []
    def handle(route):
        req = route.request
        if req.method == "OPTIONS":
            return route.fulfill(status=204, headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type,X-Access-Code"})
        path = "/" + req.url.split("/", 3)[3]
        calls.append(path)
        if path == "/api/send":
            return route.abort()          # 서버가 받았는지 알 수 없는 상황
        route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"}, body='{"ok":true,"imageId":"IMG1"}')
    page.route(SRV + "/**", handle)
    connect(page)
    page.fill("#src", "010 7777 8888")
    page.click("#sendBtn")
    page.wait_for_selector("#failMsg:not([hidden])")
    assert calls == ["/api/image", "/api/send"], f"응답이 없을 때 자동으로 다시 보내면 안 됨: {calls}"
    assert "이미 나갔을 수도" in page.inner_text("#failMsg")
    assert "아직 보낸 번호가 없어요" in page.inner_text("#hist")


def flow_애매한실패는_재시도안함(page, shot):
    calls = mock(page, send=lambda n, b: (502, {"ok": False, "error": "솔라피 응답이 이상해요 (503).", "fatal": True}))
    connect(page)
    page.fill("#src", "010 4444 5555")
    page.click("#sendBtn")
    page.wait_for_selector("#failMsg:not([hidden])")
    assert [c[0] for c in calls] == ["/api/image", "/api/send"], calls


def flow_한글접속코드(page, shot):
    calls = mock(page)
    connect(page, with_image=False)
    page.click("#viewBtn"); page.fill("#srvCode", "우리집강아지뽀삐야"); page.click("#checkBtn")
    page.wait_for_function("document.getElementById('srvInfo').textContent.includes('연결됨')")
    from urllib.parse import unquote
    assert unquote(calls[-1][2]) == "우리집강아지뽀삐야"


def flow_빈백업거부(page, shot):
    page.click("#viewBtn")
    page.fill("#tb-0", "지켜야 할 문구")
    d = tempfile.mkdtemp()
    for i, data in enumerate(['"x"', '{"templates":[]}', '{}']):
        f = os.path.join(d, f"b{i}.json"); open(f, "w").write('{"app":"card-sms:v1","data":' + data + '}')
        page.set_input_files("#importFile", f)
        page.wait_for_selector("#toast:not([hidden])")
        assert "비어 있어요" in page.inner_text("#toast")
        assert page.input_value("#tb-0") == "지켜야 할 문구", "빈 백업이 내 문구를 지우면 안 됨"


def flow_이미지와_보내기(page, shot):
    page.evaluate(SHARE_STUB)
    page.click("#viewBtn")
    page.fill("#tb-0", "안녕하세요. 빛나는청소 명함입니다.")
    p = os.path.join(tempfile.mkdtemp(), "card.png")
    Image.effect_noise((1800, 1100), 60).convert("RGB").save(p)
    page.set_input_files("#imgFile", p)
    page.wait_for_function("document.getElementById('setThumb').hidden === false")
    shot("설정이미지", store=False)
    page.click("#viewBtn")
    assert page.is_hidden("#setupHint"), "문구와 이미지를 넣으면 할 일 안내가 사라져야 함(서버는 선택)"
    assert page.is_hidden("#altBtn")
    page.fill("#src", "명함 남겨주세요 010 공공11 567오")
    assert page.inner_text("#sendBtn") == "010-0011-5675 이미지와 보내기"
    assert "받는 사람 칸에 붙여넣기" in page.inner_text("#barHint")
    assert page.is_visible("#altBtn")
    assert page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")
    shot("이미지와보내기")
    page.click("#sendBtn")
    page.wait_for_selector("#doneMsg:not([hidden])")
    sh = page.evaluate("window.__shared")
    assert len(sh) == 1 and sh[0]["text"] == "안녕하세요. 빛나는청소 명함입니다." and sh[0]["type"] == "image/jpeg" and sh[0]["name"].endswith(".jpg") and 1000 < sh[0]["size"] < 200 * 1024, sh
    assert page.evaluate("window.__copied") == ["01000115675"], "변환된 번호가 자동 복사돼야 함"
    assert "받는 사람 칸에 붙여넣으세요" in page.inner_text("#doneMsg")
    assert "이미지 공유" in page.inner_text("#hist")
    shot("넘긴뒤", store=False)
    page.reload()
    page.evaluate(SHARE_STUB)
    assert "010-0011-5675" in page.inner_text("#hist")
    assert page.evaluate("state.image && state.image.thumb.startsWith('data:image/jpeg')"), "이미지는 새로고침 후에도 남아야 함"
    # 공유 화면을 닫으면 기록하지 않는다
    page.fill("#src", "010 2222 3333")
    page.evaluate("window.__shareFail = 'AbortError'")
    page.click("#sendBtn")
    page.wait_for_timeout(400)
    assert "010-2222-3333" not in page.inner_text("#hist") and page.is_hidden("#failMsg")
    # 폰이 이미지 넘기기를 거부하면 문구만 보내기를 안내한다
    page.evaluate("window.__shareFail = 'NotAllowedError'")
    page.click("#sendBtn")
    page.wait_for_selector("#failMsg:not([hidden])")
    assert "문구만 보내기" in page.inner_text("#failMsg")
    # 문구만 보내기(번호 자동 입력)
    page.evaluate("window.__opened = []; window.__openUrl = u => { window.__opened.push(u); }; 0")
    page.click("#altBtn")
    page.wait_for_function("window.__opened.length === 1")
    assert page.evaluate("window.__opened[0]").startswith("sms:01022223333")
