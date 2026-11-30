/* Trang "Gói tin & QoS" (#/packets): sơ đồ tuần tự từng gói MQTT giữa một client thử nghiệm và broker.
 *
 *  - Đang nối broker thật: client thử nghiệm là một kết nối MQTT.js riêng; mỗi dòng trên sơ đồ là MỘT GÓI THẬT
 *    lấy từ sự kiện packetsend / packetreceive của MQTT.js (cùng các gói Wireshark bắt được ở cổng 9001).
 *  - Chế độ Demo / chưa nối broker: SimLab bên dưới giả lập broker, sinh đúng trình tự gói theo chuẩn MQTT 3.1.1.
 *
 *  Minh họa: CONNECT/CONNACK, SUBSCRIBE/SUBACK, PUBLISH với QoS 0/1/2 (PUBACK, PUBREC/PUBREL/PUBCOMP),
 *  retained, PINGREQ/PINGRESP theo keep-alive, DISCONNECT, và Last Will khi client "mất điện"
 *  (ngừng gửi gói, broker phát hiện sau 1,5 × keep-alive).
 *  Topic thử nghiệm nằm dưới home/_lab/... (dashboard bỏ qua phòng bắt đầu bằng "_").
 */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const page = $("page-packets");
  if (!page) return;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const app = () => window.SmartHomeApp;
  const realBroker = () => !!(app() && app().mode && app().mode() === "broker" && typeof mqtt !== "undefined");
  const matches = (f, t) => (window.MqttTopic ? window.MqttTopic.matches(f, t) : f === t);

  const LAB_ID = Math.random().toString(16).slice(2, 6);
  const BASE = `home/_lab/${LAB_ID}`;
  const WILL_TOPIC = `${BASE}/status`;
  $("pkSubFilter").value = `${BASE}/#`;
  $("pkPubTopic").value = `${BASE}/test`;
  $("pkWillTopic").textContent = WILL_TOPIC;

  // Ý nghĩa ngắn gọn của từng loại gói (hiện bên phải sơ đồ)
  const NOTE = {
    connect: "mở phiên MQTT trên kết nối TCP",
    connack: "broker chấp nhận phiên",
    subscribe: "đăng ký nhận theo topic filter",
    suback: "broker xác nhận, báo QoS được cấp",
    unsubscribe: "hủy đăng ký",
    unsuback: "broker xác nhận hủy",
    pingreq: "\"tôi vẫn sống\" — gửi khi rảnh quá keep-alive",
    pingresp: "broker trả lời ping",
    puback: "QoS 1: đã nhận (có thể bị gửi trùng)",
    pubrec: "QoS 2 bước 2: đã nhận, giữ lại",
    pubrel: "QoS 2 bước 3: cho phép giao tin",
    pubcomp: "QoS 2 bước 4: hoàn tất, giao đúng 1 lần",
    disconnect: "ngắt đúng cách: broker KHÔNG phát Last Will",
  };

  // ---------------- vẽ sơ đồ ----------------
  let t0 = null;
  const rows = [];
  function fmtPacket(p) {
    switch (p.cmd) {
      case "connect": return `clientId=${p.clientId} · keepalive=${p.keepalive}s · clean=${p.clean}` +
        (p.will ? ` · will=${p.will.topic}` : "");
      case "connack": return `returnCode=${p.returnCode ?? p.reasonCode ?? 0} · sessionPresent=${!!p.sessionPresent}`;
      case "publish": {
        let body = p.payload == null ? "" : typeof p.payload === "string" ? p.payload : new TextDecoder().decode(p.payload);
        if (body.length > 40) body = body.slice(0, 40) + "…";
        return `${p.topic} · QoS ${p.qos}${p.messageId ? ` · id=${p.messageId}` : ""}${p.retain ? " · retain" : ""} · "${body}"`;
      }
      case "subscribe": return `id=${p.messageId} · ` + (p.subscriptions || []).map((s) => `${s.topic} (QoS ${s.qos})`).join(", ");
      case "suback": return `id=${p.messageId} · QoS cấp=[${(p.granted || []).join(", ")}]`;
      case "puback": case "pubrec": case "pubrel": case "pubcomp": case "unsuback": return `id=${p.messageId}`;
      case "unsubscribe": return `id=${p.messageId} · ${(p.unsubscriptions || []).join(", ")}`;
      default: return "";
    }
  }
  function noteFor(p, dir) {
    if (p.cmd === "publish") {
      const who = dir === "out" ? "client gửi tin" : (p.retain ? "broker giao tin RETAINED đang giữ" : "broker giao tin cho subscriber");
      return `${who} · QoS ${p.qos}${p.qos === 0 ? ": gửi 1 lần, không xác nhận" : ""}`;
    }
    return NOTE[p.cmd] || "";
  }
  function addRow(dir, name, detail, note, cls = "") {
    const now = performance.now();
    if (t0 === null) t0 = now;
    rows.push({ dir, name, detail, note, cls, t: (now - t0) / 1000 });
    if (rows.length > 120) rows.shift();
    scheduleDraw();
  }
  function addPacket(dir, p) {
    addRow(dir, p.cmd.toUpperCase(), fmtPacket(p), noteFor(p, dir), "c-" + p.cmd);
  }
  function addEvent(text, cls = "ev") { addRow("ev", "", text, "", cls); }

  let drawPending = false;
  function scheduleDraw() {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => { drawPending = false; draw(); });
  }
  function draw() {
    const box = $("pkSeq");
    const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    box.innerHTML = rows.length ? rows.map((r) => r.dir === "ev"
      ? `<div class="pk-row ev ${r.cls}"><span class="pk-t">+${r.t.toFixed(3)}s</span><div class="pk-evt">${esc(r.detail)}</div></div>`
      : `<div class="pk-row ${r.dir} ${r.cls}"><span class="pk-t">+${r.t.toFixed(3)}s</span>
          <div class="pk-lane"><div class="pk-arrow"><b>${esc(r.name)}</b><span>${esc(r.detail)}</span></div></div>
          <span class="pk-note">${esc(r.note)}</span></div>`).join("")
      : '<p class="muted pk-empty">Bấm "Kết nối" để bắt đầu: mỗi gói MQTT gửi đi / nhận về sẽ hiện thành một mũi tên.</p>';
    if (stick) box.scrollTop = box.scrollHeight;
  }

  // =========================================================
  //  Client giả lập (khi không có broker thật) — cùng giao diện sự kiện với MQTT.js
  // =========================================================
  class SimLab {
    constructor(opts) {
      this.o = opts;
      this.h = {};
      this.id = 1;
      this.subs = [];
      this.connected = false;
      setTimeout(() => {
        this.send({ cmd: "connect", clientId: opts.clientId, keepalive: opts.keepalive, clean: true, will: opts.will });
        this.later(() => { this.recv({ cmd: "connack", returnCode: 0, sessionPresent: false }); this.connected = true; this.fire("connect"); this.arm(); });
      }, 20);
    }
    on(ev, fn) { (this.h[ev] ||= []).push(fn); return this; }
    fire(ev, ...a) { (this.h[ev] || []).forEach((f) => f(...a)); }
    send(p) { this.fire("packetsend", p); this.lastOut = Date.now(); }
    recv(p) { this.fire("packetreceive", p); }
    later(fn, ms = 25 + Math.random() * 30) { setTimeout(() => { if (!this.dead) fn(); }, ms); }
    arm() {                                   // PINGREQ khi client rảnh đủ một chu kỳ keep-alive
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.frozen || !this.connected) return;
        if (Date.now() - this.lastOut >= this.o.keepalive * 1000 - 50) {
          this.send({ cmd: "pingreq" });
          this.later(() => this.recv({ cmd: "pingresp" }));
        }
      }, 250);
    }
    subscribe(filter, { qos }) {
      const id = this.id++;
      this.send({ cmd: "subscribe", messageId: id, subscriptions: [{ topic: filter, qos }] });
      this.later(() => {
        this.recv({ cmd: "suback", messageId: id, granted: [qos] });
        this.subs = this.subs.filter((s) => s.topic !== filter).concat({ topic: filter, qos });
        for (const [topic, m] of SimLab.retained) if (matches(filter, topic)) this.deliver(topic, m.payload, Math.min(m.qos, qos), true);
      });
    }
    publish(topic, payload, { qos, retain }) {
      const id = qos ? this.id++ : undefined;
      this.send({ cmd: "publish", topic, payload, qos, retain, messageId: id });
      const routed = () => {
        if (retain) { if (payload === "") SimLab.retained.delete(topic); else SimLab.retained.set(topic, { payload, qos }); }
        const sub = this.subs.filter((s) => matches(s.topic, topic)).sort((a, b) => b.qos - a.qos)[0];
        if (sub) this.later(() => this.deliver(topic, payload, Math.min(qos, sub.qos), false), 40);
      };
      if (qos === 0) return routed();
      if (qos === 1) return this.later(() => { this.recv({ cmd: "puback", messageId: id }); routed(); });
      this.later(() => {
        this.recv({ cmd: "pubrec", messageId: id });
        this.later(() => { this.send({ cmd: "pubrel", messageId: id }); this.later(() => { this.recv({ cmd: "pubcomp", messageId: id }); routed(); }); });
      });
    }
    deliver(topic, payload, qos, retain) {   // broker -> client
      const id = qos ? 100 + this.id++ : undefined;
      this.recv({ cmd: "publish", topic, payload, qos, retain, messageId: id });
      if (qos === 1) this.later(() => this.send({ cmd: "puback", messageId: id }));
      if (qos === 2) this.later(() => {
        this.send({ cmd: "pubrec", messageId: id });
        this.later(() => { this.recv({ cmd: "pubrel", messageId: id }); this.later(() => this.send({ cmd: "pubcomp", messageId: id })); });
      });
    }
    end() {
      this.send({ cmd: "disconnect" });
      this.stop();
      this.fire("close");
    }
    freeze() {                                // "mất điện": không gửi gì nữa, broker cắt sau 1,5 × keep-alive kể từ gói cuối
      this.frozen = true;
      setTimeout(() => {
        if (this.dead) return;
        SimLab.watchers.forEach((w) => w(this.o.will.topic, this.o.will.payload));
        this.stop();
        this.fire("close");
      }, Math.max(0, this.lastOut + this.o.keepalive * 1500 - Date.now()));
    }
    stop() { this.dead = true; this.connected = false; clearInterval(this.pingTimer); }
  }
  SimLab.retained = new Map();
  SimLab.watchers = new Set();

  // =========================================================
  //  Điều khiển
  // =========================================================
  let lab = null, watcher = null, simWatch = null, frozenAt = null, wasFrozen = false, lastSent = 0, real = false;

  function setState(text, kind) {
    const p = $("pkState");
    p.className = "pill " + kind;
    p.querySelector("span").textContent = text;
  }
  function setButtons(connected) {
    $("pkConnect").disabled = connected;
    $("pkKeepalive").disabled = connected;
    for (const id of ["pkEnd", "pkFreeze", "pkSubBtn", "pkPubBtn", "pkClearRetain"]) $(id).disabled = !connected;
  }
  function lwtLine(text, kind = "") {
    const el = $("pkWill");
    el.className = "pk-will " + kind;
    el.textContent = text;
  }

  // Một subscriber KHÁC theo dõi topic Last Will của client thử nghiệm
  function startWatcher() {
    stopWatcher();
    const onWill = (topic, payload) => {
      if (topic !== WILL_TOPIC) return;
      const text = typeof payload === "string" ? payload : new TextDecoder().decode(payload);
      if (!text || !frozenAt) return;            // bỏ qua tin "online" lúc kết nối
      // Broker đếm từ GÓI CUỐI CÙNG client gửi (có thể là PINGREQ trước lúc bấm "Mất điện")
      const sec = ((Date.now() - lastSent) / 1000).toFixed(1);
      addEvent(`Subscriber khác nhận Last Will trên ${topic}: ${text} — ${sec} s sau gói cuối cùng client gửi`, "ev will");
      lwtLine(`Broker đã phát Last Will ${sec} s sau gói cuối cùng client gửi (≈ keep-alive ${ka()} s × 1,5 = ${(ka() * 1.5).toFixed(1)} s; broker kiểm tra theo chu kỳ nên có thể trễ hơn chút)`, "ok");
      frozenAt = null;
    };
    if (real) {
      watcher = mqtt.connect(app().brokerUrl(), { clientId: `lab-watch-${LAB_ID}`, clean: true, reconnectPeriod: 3000 });
      watcher.on("connect", () => watcher.subscribe(WILL_TOPIC, { qos: 1 }));
      watcher.on("message", (t, p) => onWill(t, p));
    } else {
      simWatch = onWill;
      SimLab.watchers.add(simWatch);
    }
  }
  function stopWatcher() {
    if (watcher) { watcher.end(true); watcher = null; }
    if (simWatch) { SimLab.watchers.delete(simWatch); simWatch = null; }
  }
  const ka = () => Math.max(2, Math.min(60, Number.parseInt($("pkKeepalive").value, 10) || 5));

  function connect() {
    if (lab) return;
    real = realBroker();
    rows.length = 0;
    t0 = null;
    $("pkMode").textContent = real
      ? `Broker thật (${app().brokerUrl()}): mỗi mũi tên là một gói thật do MQTT.js gửi / nhận`
      : "Không có broker thật (chế độ Demo): broker được giả lập theo đúng trình tự gói của MQTT 3.1.1";
    const opts = {
      clientId: `lab-${LAB_ID}`, keepalive: ka(), clean: true, reconnectPeriod: 0, connectTimeout: 5000,
      will: { topic: WILL_TOPIC, payload: JSON.stringify({ state: "offline", reason: "lwt" }), qos: 1, retain: false },
    };
    // manualConnect: gắn bộ theo dõi gói TRƯỚC rồi mới kết nối, để thấy cả gói CONNECT đầu tiên
    lab = real ? mqtt.connect(app().brokerUrl(), { ...opts, manualConnect: true }) : new SimLab(opts);
    wasFrozen = false;
    lab.on("packetsend", (p) => { lastSent = Date.now(); addPacket("out", p); });
    lab.on("packetreceive", (p) => addPacket("in", p));
    lab.on("connect", () => {
      setState("Đã kết nối", "on");
      setButtons(true);
      lwtLine(`Last Will đã đăng ký trong gói CONNECT. Bấm "Mất điện" để xem broker phát nó sau khoảng ${(ka() * 1.5).toFixed(1)} s.`);
    });
    lab.on("close", () => {
      if (wasFrozen) addEvent("Broker đóng kết nối TCP vì quá 1,5 × keep-alive không nhận được gói nào (không có DISCONNECT)", "ev bad");
      else addEvent("Kết nối TCP đã đóng");
      cleanup();
    });
    lab.on("error", (e) => addEvent("Lỗi: " + (e.message || e), "ev bad"));
    startWatcher();
    setState("Đang kết nối…", "wait");
    if (real) lab.connect();
  }
  function cleanup() {
    lab = null;
    setState("Chưa kết nối", "");
    setButtons(false);
    if (!frozenAt) setTimeout(stopWatcher, 500);
  }

  $("pkConnect").addEventListener("click", connect);
  $("pkEnd").addEventListener("click", () => {
    if (!lab) return;
    frozenAt = null;
    lwtLine("Ngắt đúng cách có gói DISCONNECT nên broker hủy Last Will — subscriber khác không nhận gì.");
    lab.end();
  });
  $("pkFreeze").addEventListener("click", () => {
    if (!lab) return;
    frozenAt = Date.now();
    wasFrozen = true;
    setState("Mất điện — không gửi gói nào", "wait");
    for (const id of ["pkEnd", "pkFreeze", "pkSubBtn", "pkPubBtn", "pkClearRetain"]) $(id).disabled = true;
    addEvent(`Client "mất điện": ngừng gửi mọi gói, kể cả PINGREQ (kết nối TCP vẫn mở). Broker sẽ cắt sau khoảng ${(ka() * 1.5).toFixed(1)} s kể từ gói cuối cùng…`, "ev bad");
    lwtLine(`Đang chờ broker phát hiện… (keep-alive ${ka()} s × 1,5)`, "wait");
    if (real) lab._destroyKeepaliveManager();   // MQTT.js 5: dừng bộ hẹn giờ PINGREQ, socket vẫn giữ nguyên
    else lab.freeze();
  });
  $("pkSubForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = $("pkSubFilter").value.trim();
    const err = window.MqttTopic ? window.MqttTopic.filterError(f) : (f ? null : "Nhập topic filter");
    if (err) { addEvent(err, "ev bad"); return; }
    if (lab) lab.subscribe(f, { qos: +$("pkSubQos").value });
  });
  $("pkPubForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const t = $("pkPubTopic").value.trim();
    if (!t || /[+#]/.test(t)) { addEvent("Topic publish phải cụ thể, không chứa + hoặc #", "ev bad"); return; }
    if (lab) lab.publish(t, $("pkPubPayload").value, { qos: +page.querySelector("input[name=pkQos]:checked").value, retain: $("pkRetain").checked });
  });
  $("pkClearRetain").addEventListener("click", () => {
    if (lab) lab.publish($("pkPubTopic").value.trim(), "", { qos: 0, retain: true });
    addEvent("Gửi payload rỗng kèm retain: broker xóa tin retained của topic này");
  });
  $("pkClear").addEventListener("click", () => { rows.length = 0; t0 = null; draw(); });
  $("pkKeepalive").addEventListener("input", () => { $("pkKaHint").textContent = `→ broker cắt sau ${(ka() * 1.5).toFixed(1)} s im lặng`; });

  setButtons(false);
  draw();
})();
