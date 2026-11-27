/* Trang "Topic & Wildcard" (#/topics): minh họa mô hình publish/subscribe và topic phân cấp, wildcard + và #.
 *
 *  1. Phòng thí nghiệm pub/sub: một publisher và 3 subscriber, mỗi subscriber có filter riêng.
 *     - Đang nối broker thật: mỗi subscriber là MỘT KẾT NỐI MQTT RIÊNG tới broker -> chính Mosquitto so khớp topic
 *       (xem thêm 3 client trong ô KPI $SYS ở Trang chủ).
 *     - Chế độ Demo: broker giả lập trong trình duyệt so khớp theo cùng luật (hàm matches bên dưới).
 *  2. Cây topic dựng từ mọi message dashboard nhận được; gõ filter để tô sáng các topic khớp.
 *
 * Luật so khớp (MQTT 3.1.1, mục 4.7):
 *   +  thay đúng MỘT tầng            home/+/light/state  khớp home/living/light/state
 *   #  thay mọi tầng còn lại (kể cả 0 tầng), chỉ được đứng cuối   home/#  khớp home, home/a, home/a/b/c
 *   Topic bắt đầu bằng $ (vd $SYS/...) không khớp filter có + hoặc # ở tầng đầu.
 */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const page = $("page-topics");
  if (!page) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // ---------------- luật wildcard ----------------
  function filterError(f) {
    if (!f) return "Nhập topic filter";
    const lv = f.split("/");
    for (let i = 0; i < lv.length; i++) {
      if (lv[i].includes("#") && (lv[i] !== "#" || i !== lv.length - 1)) return "# phải đứng một mình ở tầng cuối cùng";
      if (lv[i].includes("+") && lv[i] !== "+") return "+ phải đứng một mình trong một tầng (vd home/+/light)";
    }
    return null;
  }
  function matches(filter, topic) {
    const f = filter.split("/"), t = topic.split("/");
    if (topic.startsWith("$") && (f[0] === "+" || f[0] === "#")) return false;
    for (let i = 0; i < f.length; i++) {
      if (f[i] === "#") return true;
      if (i >= t.length) return false;
      if (f[i] !== "+" && f[i] !== t[i]) return false;
    }
    return f.length === t.length;
  }
  window.MqttTopic = { matches, filterError };       // để thử nhanh trong Console

  const visible = () => page.classList.contains("active");
  const app = () => window.SmartHomeApp;
  const mode = () => (app() && app().mode ? app().mode() : "off");

  // =========================================================
  //  1. PUBLISHER + 3 SUBSCRIBER
  // =========================================================
  const SUBS = [
    { name: "Logger lưu lịch sử", filter: "home/#" },
    { name: "Màn hình phòng khách", filter: "home/living/#" },
    { name: "App theo dõi đèn", filter: "home/+/light/state" },
  ].map((s, i) => ({ ...s, i, n: 0, recent: [], client: null, got: null }));
  const PUB_PRESETS = [
    ["home/living/light/set", '{"on":true}', "Bật đèn phòng khách"],
    ["home/bedroom/light/set", '{"on":false}', "Tắt đèn phòng ngủ"],
    ["home/kitchen/hood-fan/set", '{"on":true,"speed":2}', "Bật quạt hút bếp"],
    ["home/test", "xin chào", "Topic chỉ có 2 tầng"],
  ];
  let lastPub = null;           // {topic, at} — để biết subscriber nào nhận được tin vừa publish
  let usingBroker = false;

  function subsHtml() {
    $("tpSubs").innerHTML = SUBS.map((s) => `
      <div class="tp-sub" id="tpSub${s.i}">
        <div class="tp-sub-head"><b>${esc(s.name)}</b><span class="tp-n" id="tpSubN${s.i}">0 tin</span></div>
        <form class="tp-sub-filter" data-i="${s.i}">
          <span class="hint">subscribe</span>
          <input value="${esc(s.filter)}" spellcheck="false" aria-label="Topic filter của ${esc(s.name)}">
          <button class="btn sm" type="submit">Đổi</button>
        </form>
        <p class="tp-sub-err" id="tpSubErr${s.i}" hidden></p>
        <p class="tp-got" id="tpGot${s.i}"></p>
        <ul class="tp-recent" id="tpRecent${s.i}"><li class="muted">Chưa nhận tin nào</li></ul>
      </div>`).join("");
    $("tpSubs").querySelectorAll("form").forEach((f) => f.addEventListener("submit", (e) => {
      e.preventDefault();
      const s = SUBS[+f.dataset.i];
      const v = f.querySelector("input").value.trim();
      const err = filterError(v);
      const box = $(`tpSubErr${s.i}`);
      box.hidden = !err;
      box.textContent = err || "";
      if (err) return;
      if (s.client) { s.client.unsubscribe(s.filter); s.client.subscribe(v, { qos: 1 }); }
      s.filter = v;
      s.n = 0;
      s.recent = [];
      drawSub(s);
    }));
  }

  let subTimer = null;
  const dirty = new Set();
  function deliver(s, topic, text) {
    s.n++;
    s.recent.unshift({ topic, text, at: Date.now() });
    s.recent.length = Math.min(s.recent.length, 6);
    if (lastPub && topic === lastPub.topic && Date.now() - lastPub.at < 2000 && !s.got) s.got = true;
    dirty.add(s);
    if (!subTimer) subTimer = setTimeout(() => { subTimer = null; dirty.forEach(drawSub); dirty.clear(); }, 250);
  }
  function drawSub(s) {
    $(`tpSubN${s.i}`).textContent = `${s.n} tin`;
    $(`tpRecent${s.i}`).innerHTML = s.recent.length
      ? s.recent.map((m) => `<li${lastPub && m.topic === lastPub.topic && m.at >= lastPub.at ? ' class="mine"' : ""}><code>${esc(m.topic)}</code></li>`).join("")
      : '<li class="muted">Chưa nhận tin nào</li>';
    const card = $(`tpSub${s.i}`);
    if (s.got === true) {
      $(`tpGot${s.i}`).textContent = "✓ Nhận được tin vừa publish";
      card.classList.add("hit");
    }
  }

  // Broker thật: mỗi subscriber là một kết nối MQTT riêng (broker làm việc so khớp)
  function ensureClients() {
    const want = mode() === "broker" && typeof mqtt !== "undefined";
    if (want === usingBroker) return;
    usingBroker = want;
    for (const s of SUBS) {
      if (s.client) { s.client.end(true); s.client = null; }
      if (!want) continue;
      s.client = mqtt.connect(app().brokerUrl(), {
        clientId: `sub-demo-${s.i}-${Math.random().toString(16).slice(2, 6)}`, clean: true, reconnectPeriod: 3000, connectTimeout: 5000,
      });
      s.client.on("connect", () => s.client.subscribe(s.filter, { qos: 1 }));
      s.client.on("message", (topic, payload) => deliver(s, topic, payload.toString()));
    }
    $("tpMode").textContent = want
      ? "Broker thật: mỗi subscriber là một kết nối MQTT riêng, Mosquitto tự so khớp topic"
      : mode() === "demo"
        ? "Chế độ Demo: broker giả lập trong trình duyệt so khớp topic theo cùng luật MQTT"
        : "Chưa kết nối broker — bấm Kết nối hoặc Demo ở thanh trên";
  }

  function publish(topic, payload) {
    const res = $("tpPubResult");
    if (!topic || /[+#]/.test(topic)) {
      res.className = "tp-result bad";
      res.textContent = "Topic để publish phải cụ thể, không được chứa + hoặc # (wildcard chỉ dùng khi subscribe).";
      return;
    }
    for (const s of SUBS) {
      s.got = false;
      $(`tpGot${s.i}`).textContent = "";
      $(`tpSub${s.i}`).classList.remove("hit", "miss");
    }
    lastPub = { topic, at: Date.now() };
    if (!app() || !app().publishRaw(topic, payload)) {
      res.className = "tp-result bad";
      res.textContent = "Chưa kết nối broker — bấm Kết nối hoặc Demo ở thanh trên rồi thử lại.";
      return;
    }
    res.className = "tp-result";
    res.textContent = "Đã publish, đang chờ broker chuyển tin…";
    setTimeout(() => {
      const got = SUBS.filter((s) => s.got);
      for (const s of SUBS) {
        if (!s.got) {
          $(`tpGot${s.i}`).textContent = `✗ Không nhận: ${s.filter} không khớp ${topic}`;
          $(`tpSub${s.i}`).classList.add("miss");
        }
      }
      res.className = "tp-result ok";
      res.innerHTML = `1 lần publish → broker chuyển tới <b>${got.length}/${SUBS.length}</b> subscriber` +
        (got.length ? `: ${got.map((s) => esc(s.name)).join(", ")}` : "") +
        ". Publisher không biết, cũng không cần biết ai nhận.";
    }, 1200);
  }

  $("tpPubChips").innerHTML = PUB_PRESETS.map(([t, p, label], i) =>
    `<button type="button" class="tp-chip" data-i="${i}" title="${esc(label)}"><code>${esc(t)}</code></button>`).join("");
  $("tpPubChips").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-i]");
    if (!b) return;
    const [t, p] = PUB_PRESETS[+b.dataset.i];
    $("tpPubTopic").value = t;
    $("tpPubPayload").value = p;
  });
  $("tpPubForm").addEventListener("submit", (e) => {
    e.preventDefault();
    ensureClients();
    publish($("tpPubTopic").value.trim(), $("tpPubPayload").value);
  });

  // =========================================================
  //  2. CÂY TOPIC + THỬ WILDCARD
  // =========================================================
  const PRESETS = [
    ["home/+/light/state", "Trạng thái đèn ở mọi phòng: + thay đúng một tầng (tên phòng)."],
    ["home/living/#", "Mọi topic của phòng khách: # thay mọi tầng còn lại."],
    ["home/+/+/status", "Online/offline của mọi thiết bị — topic broker phát Last Will (LWT)."],
    ["home/kitchen/+/set", "Lệnh gửi tới các thiết bị nhà bếp."],
    ["home/#", "Mọi topic dưới home."],
    ["home/+", "Không khớp gì: topic của hệ thống có 4 tầng, còn + chỉ thay đúng 1 tầng."],
    ["#", "Mọi topic — nhưng KHÔNG gồm $SYS/... (topic bắt đầu bằng $ phải subscribe riêng)."],
    ["home/living/light/state", "Không có wildcard: khớp đúng một topic."],
  ];
  const seen = new Map();       // topic -> số message
  let treeDirty = false;
  const closed = new Set();     // các nhánh người dùng đã thu gọn

  function currentFilter() { return $("tpFilter").value.trim(); }

  function buildTree() {
    const root = { kids: new Map() };
    for (const topic of seen.keys()) {
      let node = root;
      topic.split("/").forEach((seg, i, arr) => {
        if (!node.kids.has(seg)) node.kids.set(seg, { seg, path: arr.slice(0, i + 1).join("/"), kids: new Map(), topic: null });
        node = node.kids.get(seg);
      });
      node.topic = topic;
    }
    return root;
  }
  // Đếm số topic (lá) và số topic khớp trong một nhánh
  function tally(node, f) {
    let total = node.topic ? 1 : 0, hit = node.topic && f && matches(f, node.topic) ? 1 : 0;
    for (const k of node.kids.values()) { const r = tally(k, f); total += r[0]; hit += r[1]; }
    node.total = total;
    node.hit = hit;
    return [total, hit];
  }
  const sortKids = (n) => [...n.kids.values()].sort((a, b) => a.seg.localeCompare(b.seg));

  function nodeHtml(node, f) {
    const kids = sortKids(node);
    const leafOnly = kids.length && kids.every((k) => !k.kids.size);
    const chip = (k) => `<span class="tp-leaf${f && matches(f, k.topic) ? " on" : ""}" title="${esc(k.topic)} · ${seen.get(k.topic)} tin">${esc(k.seg)}</span>`;
    const label = `<span class="tp-seg${node.hit ? " on" : ""}">${esc(node.seg)}</span>` +
      (node.topic ? chip({ ...node, seg: "(chính nó)" }) : "");
    if (leafOnly) {                     // tầng cuối: hiện các topic con thành chip trên một dòng
      return `<li class="tp-row"><span class="tp-seg${node.hit ? " on" : ""}">${esc(node.seg)}</span>` +
        `<span class="tp-leaves">${kids.map(chip).join("")}</span></li>`;
    }
    if (!kids.length) return `<li class="tp-row">${chip(node)}</li>`;
    return `<li><details${closed.has(node.path) ? "" : " open"} data-path="${esc(node.path)}">` +
      `<summary>${label}<span class="tp-count">${f ? `${node.hit}/` : ""}${node.total}</span></summary>` +
      `<ul>${kids.map((k) => nodeHtml(k, f)).join("")}</ul></details></li>`;
  }

  function drawTree() {
    treeDirty = false;
    const f = currentFilter();
    const err = filterError(f);
    const msg = $("tpFilterMsg");
    msg.className = "tp-filter-msg" + (err ? " bad" : "");
    const root = buildTree();
    const [total, hit] = tally(root, err ? "" : f);
    msg.textContent = err || `Khớp ${hit} / ${total} topic đã thấy`;
    $("tpTree").innerHTML = total
      ? `<ul>${sortKids(root).map((k) => nodeHtml(k, err ? "" : f)).join("")}</ul>`
      : '<p class="muted">Chưa thấy topic nào — bấm Kết nối hoặc Demo ở thanh trên.</p>';
    const preset = PRESETS.find(([p]) => p === f);
    $("tpPresetDesc").textContent = preset ? preset[1] : "";
    $("tpPresets").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.f === f));
  }

  $("tpPresets").innerHTML = PRESETS.map(([f]) => `<button type="button" class="tp-chip" data-f="${esc(f)}"><code>${esc(f)}</code></button>`).join("");
  $("tpPresets").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-f]");
    if (!b) return;
    $("tpFilter").value = b.dataset.f;
    drawTree();
  });
  $("tpFilter").addEventListener("input", drawTree);
  $("tpTree").addEventListener("toggle", (e) => {
    const d = e.target;
    if (d.tagName !== "DETAILS") return;
    if (d.open) closed.delete(d.dataset.path); else closed.add(d.dataset.path);
  }, true);

  // ---------------- nhận message ----------------
  window.addEventListener("sh:mqtt", (e) => {
    const { topic, text } = e.detail;
    seen.set(topic, (seen.get(topic) || 0) + 1);
    treeDirty = true;
    // Demo / chưa có client riêng: so khớp ngay trong trang (broker thật thì các client riêng đã nhận)
    if (!usingBroker) for (const s of SUBS) if (matches(s.filter, topic)) deliver(s, topic, text);
  });
  setInterval(() => {
    if (!visible()) return;
    ensureClients();
    if (treeDirty) drawTree();
  }, 1000);
  window.addEventListener("sh:topics-show", () => { ensureClients(); drawTree(); });

  subsHtml();
  $("tpFilter").value = PRESETS[0][0];
  drawTree();
})();
