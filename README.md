# 🏠 Nhà thông minh qua MQTT

Hệ thống điều khiển và giám sát nhà thông minh xây dựng trên giao thức **MQTT**. Các thành phần gồm
broker **Mosquitto**, thiết bị thật (**ESP32**) và thiết bị giả lập (**Python**), **dashboard web**,
**automation engine** chạy luật tự động, và **logger** lưu lịch sử vào SQLite.

Các thành phần không gọi trực tiếp nhau. Tất cả chỉ *publish* và *subscribe* qua broker, nên có thể
thêm, bớt hoặc thay một phần mà không phải sửa các phần còn lại.

---

## Mục lục

1. [Bắt đầu nhanh](#1-bắt-đầu-nhanh)
2. [Kiến trúc](#2-kiến-trúc)
3. [Thiết bị](#3-thiết-bị)
4. [Thiết kế topic](#4-thiết-kế-topic)
5. [Các tính năng MQTT được minh họa](#5-các-tính-năng-mqtt-được-minh-họa)
6. [Luật tự động & kịch bản](#6-luật-tự-động--kịch-bản)
7. [ESP32 thật](#7-esp32-thật)
8. [Tham chiếu lệnh](#8-tham-chiếu-lệnh)
9. [Kịch bản thuyết trình](#9-kịch-bản-thuyết-trình-10-phút)
10. [Xử lý sự cố](#10-xử-lý-sự-cố)
11. [Hướng mở rộng](#11-hướng-mở-rộng)

---

## 1. Bắt đầu nhanh

> Thông báo Telegram/Email, xác thực + ACL, biểu đồ lịch sử: xem [MO_RONG.md](docs/MO_RONG.md).

**Yêu cầu:** Python 3.9+, và Docker *hoặc* Mosquitto cài sẵn.

```bash
pip install -r backend/requirements.txt

docker compose up -d                       # broker :1883 / :9001 + dashboard http://localhost:8080
python backend/run_simulator.py                 # terminal 1 — 20 thiết bị giả lập
python backend/run_automation.py            # terminal 2 — luật & kịch bản
python backend/run_logger.py                    # terminal 3 — (tùy chọn) lưu lịch sử
```

Mở **http://localhost:8080**. Dashboard tự kết nối `ws://localhost:9001` và tự phát hiện mọi thiết bị.

<details>
<summary><b>Không dùng Docker?</b></summary>

1. Cài Mosquitto: <https://mosquitto.org/download/> · macOS `brew install mosquitto` · Ubuntu `sudo apt install mosquitto mosquitto-clients`
2. Trong `infra/broker/mosquitto.conf`, đổi `persistence_location` thành một thư mục có thật (ví dụ `./data/`).
3. Chạy broker: `mosquitto -c infra/broker/mosquitto.conf -v`
4. Phục vụ dashboard: `python -m http.server 8080 --directory frontend`
5. Chạy `backend/run_simulator.py`, `backend/run_automation.py`, `backend/run_logger.py` như trên.
</details>

<details>
<summary><b>Chỉ muốn xem giao diện (không cần broker)</b></summary>

Đăng nhập bằng tài khoản `user` rồi mở `index.html?demo=1`. Broker, 20 thiết bị và
automation engine đều được giả lập trong trình duyệt, dùng cùng topic và cùng luật. Nên dùng làm
phương án dự phòng khi thuyết trình.

Link công khai <https://nhom9-ltm.github.io/MQTT/> giả lập luôn cả API (`frontend/mock/api.js`), nên đăng nhập,
đăng ký, trang quản trị, Lịch sử và Tiền điện đều dùng được mà không cần máy chủ — xem [CACH_CHAY.md mục C](CACH_CHAY.md#c-chế-độ-demo-dự-phòng-không-cần-broker).
</details>

<details>
<summary><b>Chạy toàn bộ trong Docker</b></summary>

```bash
docker compose --profile full up -d       # thêm automation + simulator chạy nền
docker compose logs -f automation         # xem log
```
Khi thuyết trình, nên chạy bằng terminal như ở trên để khán giả thấy log lệnh qua lại.
</details>

---

## 2. Kiến trúc

```
 ┌───────────────────┐ MQTT :1883  ┌──────────────────┐ WebSocket :9001 ┌──────────────────────┐
 │ ESP32 node (lab)  │ ──state───▶ │                  │ ──state───────▶ │ Dashboard web        │
 │ relay, DHT22, PIR │ ◀───set──── │                  │ ◀──set──────────│ điều khiển, biểu đồ  │
 ├───────────────────┤             │    Mosquitto     │                 └──────────────────────┘
 │ run_simulator.py  │ ──state───▶ │  retain · LWT    │ MQTT :1883      ┌──────────────────────┐
 │ 20 thiết bị ảo    │ ◀───set──── │  QoS · session   │ ◀─────────────▶ │ run_automation.py    │
 └───────────────────┘             │                  │                 │ luật + kịch bản      │
                                   │                  │ ──────────────▶ ├──────────────────────┤
                                   └──────────────────┘                 │ run_logger → SQLite  │
                                                                        └──────────────────────┘
```

| Thành phần | File | Vai trò |
|---|---|---|
| Broker | `infra/broker/mosquitto.conf`, `infra/broker/acl.conf` | Mosquitto: cổng 1883 (MQTT/TCP), 9001 (WebSocket), persistence, `$SYS`, ACL mẫu |
| Thiết bị giả lập | `backend/simulator/devices.py`, `backend/simulator/house.py`, `backend/controllers/simulator_controller.py` | 4 phòng, 20 thiết bị; mỗi thiết bị là một MQTT client có LWT riêng |
| Thiết bị thật | `firmware/esp32/esp32_smarthome_node/` | ESP32: 2 relay, DHT22, PIR, công tắc từ, MQ-2, nút nhấn |
| Automation | `backend/services/automation_service.py`, `backend/controllers/automation_controller.py` + `backend/config/rules.json`, `scenes.json` | Chạy luật, kịch bản, quản lý chế độ nhà |
| Dashboard | `frontend/` | Giao diện web (MQTT.js + Chart.js); `frontend/mock/demo.js` dùng cho chế độ Demo |
| Logger | `backend/controllers/logger_controller.py`, `backend/services/logger_service.py` | Lưu state, lệnh và cảnh báo vào `backend/data/smarthome.db`; xuất CSV, in báo cáo |
| Thông báo | `backend/controllers/notifier_controller.py` | Telegram / Email cho cảnh báo `critical` ([MO_RONG.md](docs/MO_RONG.md)) |
| API lịch sử | `backend/controllers/api_controller.py` | Biểu đồ lịch sử cho trang Lịch sử (`frontend/index.html#/history`) ([MO_RONG.md](docs/MO_RONG.md)) |
| Bản cũ | `docs/legacy/v1-monitor/` | Phiên bản 1: chỉ giám sát nhiệt độ/độ ẩm |

### Cấu trúc thư mục

Bản đồ đầy đủ "chức năng nào nằm ở file nào": [docs/CAU_TRUC_THU_MUC_THEO_CHUC_NANG.md](docs/CAU_TRUC_THU_MUC_THEO_CHUC_NANG.md).

```
frontend/                giao diện (phục vụ bằng web server tĩnh)
├── index.html (ứng dụng một trang: Trang chủ, Thiết bị, Kịch bản, Luật, Thông báo, Lịch sử, Log) · history.html (chỉ chuyển hướng)
├── css/                 style.css (màu, thẻ, nút) · history.css
├── layout/              layout.css (bố cục, lưới, responsive) · sidebar_wireframe.html
├── js/                  app.js (MQTT + điều khiển) · session.js, login.js (đăng nhập) · admin.js · history.js
└── mock/                demo.js (broker + thiết bị + automation giả lập trong trình duyệt)

backend/                 backend Python (chạy từ thư mục gốc repo: python backend/run_<tên>.py)
├── run_simulator.py · run_automation.py · run_logger.py · run_notifier.py · run_api.py   điểm vào
├── controllers/         nhận MQTT / HTTP / tham số dòng lệnh, chuyển cho services
├── services/            nghiệp vụ: đăng nhập, luật tự động, ghi log, thông báo, số liệu lịch sử
├── repositories/        truy vấn PostgreSQL (tài khoản, quản trị) và SQLite (lịch sử)
├── simulator/           căn nhà + 20 thiết bị giả lập, Telegram/SMTP giả
├── database/            schema.sql (tạo bảng) · seed.py (dữ liệu demo) · seed_history.py (lịch sử mẫu)
├── common/              tham số CLI, tạo MQTT client, đường dẫn dùng chung
├── config/              rules.json, scenes.json (luật & kịch bản automation thực thi)
├── tests/               kiểm thử
└── data/                *.db sinh ra khi chạy (không commit)

infra/broker/            mosquitto*.conf, acl.conf, setup_auth.py, test_acl.py
firmware/esp32/          firmware ESP32 thật
docs/                    tài liệu; docs/legacy/ là phiên bản 1 (chỉ giám sát)
```

### Hai nguyên tắc thiết kế

**1. Tách lệnh (`set`) khỏi trạng thái (`state`).** Bấm công tắc trên dashboard chỉ gửi lệnh đi.
Giao diện chỉ đổi khi thiết bị báo lại `state` mới. Nhờ vậy dashboard luôn đúng với thực tế, kể cả khi
đèn được bật bằng nút trên ESP32 hay do automation bật. Nếu thiết bị không phản hồi trong 4 giây,
dashboard sẽ cảnh báo.

**2. Tự phát hiện thiết bị (discovery) qua retained `status`.** Mỗi thiết bị tự mô tả loại và khả năng
của nó (`type`, `caps`). Dashboard và automation tự nhận thiết bị mới mà không cần cấu hình, và dashboard
tự dựng thẻ điều khiển phù hợp với từng loại.

---

## 3. Thiết bị

| Phòng | Thiết bị — topic `home/<phòng>/<id>` |
|---|---|
| **Phòng khách** `living` | `climate` nhiệt ẩm · `light` đèn có dimmer · `fan` quạt 3 số · `ac` điều hòa · `curtain` rèm · `tv-plug` ổ cắm đo điện · `motion` cảm biến chuyển động |
| **Phòng ngủ** `bedroom` | `climate` · `light` · `ac` · `curtain` |
| **Nhà bếp** `kitchen` | `climate` · `light` · `hood-fan` quạt hút · `stove-plug` bếp điện · `gas` cảm biến gas |
| **Lối vào** `entrance` | `lock` khóa cửa · `door` cảm biến cửa · `motion` · `porch-light` đèn hiên |
| **Lab** `lab` — *ESP32 thật* | `esp32-01` bo mạch · `climate` DHT22 · `light` relay 1 · `fan` relay 2 · `motion` PIR · `door` reed · `gas` MQ-2 |

Bộ giả lập có mô phỏng vật lý đơn giản để demo trông thật hơn:
- Bật điều hòa thì nhiệt độ phòng hạ dần về mức đặt.
- Mở rèm vào ban ngày thì phòng nóng lên.
- Bếp điện tự đóng/ngắt theo rơ-le nhiệt.
- Ổ cắm cộng dồn số kWh đã dùng.

Các thiết bị giả lập nhận thêm 2 lệnh đặc biệt:
- `{"action":"trigger"}`: giả lập sự kiện vật lý (có chuyển động, mở cửa, rò rỉ gas, nắng nóng).
- `{"action":"crash"}`: giả lập mất điện. Thiết bị ngắt kết nối đột ngột để broker phát LWT, rồi tự bật lại sau `--revive` giây.

---

## 4. Thiết kế topic

Mọi topic đều có đúng **4 cấp** `home/<phòng>/<thiết bị>/<loại>`, nên dashboard chỉ cần subscribe một
wildcard: **`home/+/+/+`**.

| Topic | Chiều | QoS | Retain | Ví dụ payload |
|---|---|:-:|:-:|---|
| `home/<phòng>/<id>/status` | thiết bị → | 1 | ✔ | `{"state":"online","type":"light","name":"Đèn trần","caps":{"dimmable":true}}` |
| ↳ LWT của thiết bị | broker → | 1 | ✔ | `{"state":"offline","reason":"lwt"}` |
| `home/<phòng>/<id>/state` | thiết bị → | 1 | ✔ | `{"on":true,"brightness":80,"power":14.4}` · `{"temperature":28.4,"humidity":61}` |
| `home/<phòng>/<id>/set` | → thiết bị | 1 | ✘ | `{"on":false}` · `{"position":50}` · `{"target":25}` · `{"locked":true}` |
| `home/_auto/engine/status` | engine → | 1 | ✔ | danh sách luật + kịch bản (có LWT) |
| `home/_auto/mode/state` | engine → | 1 | ✔ | `{"mode":"away"}` — `home` / `away` / `night` |
| `home/_auto/mode/set` | → engine | 1 | ✘ | `{"mode":"night"}` |
| `home/_auto/scene/set` | → engine | 1 | ✘ | `{"scene":"sleep"}` |
| `home/_auto/rule/set` | → engine | 1 | ✘ | `{"id":"gas_leak","enabled":false}` |
| `home/_auto/security/state` | engine → | 1 | ✔ | `{"state":"armed_away","remaining":null,"trigger":null}` — xem [AN_NINH.md](docs/AN_NINH.md) |
| `home/_auto/security/set` | → engine | 1 | ✘ | `{"action":"disarm","pin":"1234"}` · `{"action":"panic"}` |
| `home/_auto/notify/event` | engine → | 1 | ✘ | `{"level":"critical","text":"Phát hiện khí gas…"}` |

**Lệnh dùng giá trị tuyệt đối** (`{"on":true}`), không dùng `toggle`. Lý do: QoS 1 có thể giao một message
hai lần. Với lệnh tuyệt đối, nhận hai lần vẫn cho cùng kết quả (*idempotent*); với `toggle` thì đèn sẽ bị
bật rồi tắt ngay.

Các trường `from` / `via` trong lệnh chỉ để hiển thị và ghi log ai đã ra lệnh. Thiết bị bỏ qua các khóa
mà nó không hiểu.

---

## 5. Các tính năng MQTT được minh họa

| Tính năng | Thể hiện ở đâu | Cách thấy trên hệ thống |
|---|---|---|
| **Topic phân cấp & wildcard** | `home/<phòng>/<id>/<loại>`, subscribe `+` | Chạy `backend/run_simulator.py --rooms living` trước, sau đó chạy thêm các phòng khác: phòng mới tự xuất hiện. Trang **Topic & Wildcard** (`#/topics`): cây topic, gõ filter `+` / `#` để tô các topic khớp |
| **Publish/subscribe so với client–server** | trang **Topic & Wildcard** (`js/topics.js`) | Một publisher và 3 subscriber có filter riêng (với broker thật là 3 kết nối MQTT riêng): bấm Publish để thấy broker chỉ chuyển tin cho subscriber khớp topic |
| **Retained message** | `status`, `state`, chế độ nhà | F5 dashboard thì trạng thái hiện ngay; cột *Retain* ✓ trong log |
| **Last Will (LWT)** | thiết bị ảo, ESP32, automation, dashboard | Bấm **Mất điện**: sau ≤ 15 giây thẻ chuyển *Offline · LWT* |
| **LWT dùng chung cho nhiều thiết bị** | ESP32 đặt LWT trên `esp32-01/status`; thiết bị con khai `"node"` | Rút điện ESP32: cả 6 thẻ Lab chuyển *Bo mạch offline* |
| **Keep-alive** | `--keepalive 10` | `kill -9` tiến trình: LWT đến sau khoảng 1,5 × keep-alive. Trang **Gói tin & QoS**: thấy PINGREQ/PINGRESP định kỳ; nút *Mất điện* ngừng gửi gói, nút *Ngắt đúng cách* gửi DISCONNECT (không có LWT) |
| **Ngắt kết nối có kiểm soát** | Ctrl+C gửi `offline (graceful)` + DISCONNECT | Badge *Offline* (không có LWT) |
| **QoS 0 / 1 / 2** | `--qos` khi publish state; lệnh luôn QoS 1 | Cột *QoS* trong Message log. Trang **Gói tin & QoS** (`#/packets`): publish QoS 0/1/2 và xem từng gói PUBACK, PUBREC/PUBREL/PUBCOMP trên sơ đồ tuần tự |
| **Persistent session** | logger: `clean_session=False`, client id cố định | Tắt logger 30 giây rồi bật lại: `session_present=True` và các dòng `↺ nhận bù` |
| **Tách rời publisher / subscriber** | automation chỉ là một client như bao client khác | Tắt automation: thiết bị và dashboard vẫn chạy, chỉ mất luật tự động |
| **$SYS** | `sys_interval 5` | Ô KPI *Client trên broker* |
| **Xác thực & ACL** | `infra/broker/acl.conf` | Dashboard chỉ được ghi `…/set`, không thể giả mạo `state` của thiết bị |
| **Mã hóa TLS** | cổng 8883 (MQTT/TLS), 8443 (`wss://`) — [docs/TLS.md](docs/TLS.md) | Wireshark: cổng 1883 đọc được cả PIN, cổng 8883 chỉ thấy `TLS Application Data` |

> **Vì sao ESP32 cần "node"?** Mỗi kết nối MQTT chỉ khai báo được **một** Last Will. ESP32 dùng một kết nối
> cho 6 thiết bị, nên LWT gắn với bo mạch. Dashboard và automation coi một thiết bị con là offline khi bo
> mạch của nó offline. Ngược lại, mỗi thiết bị giả lập có kết nối riêng nên có LWT riêng, giống thiết bị
> WiFi ngoài thực tế.

---

## 6. Luật tự động & kịch bản

### Cấu trúc một luật (`backend/config/rules.json`)

```json
{
  "id": "living_hot",
  "name": "Phòng khách nóng → bật điều hòa",
  "trigger":    {"device": "living/climate", "field": "temperature", "op": ">", "value": 31},
  "conditions": [{"mode": ["home"]},
                 {"device": "living/ac", "field": "on", "op": "==", "value": false}],
  "actions":    [{"device": "living/ac", "set": {"on": true, "mode": "cool", "target": 26}},
                 {"notify": "Phòng khách {temperature}°C — đã bật điều hòa", "level": "info"}],
  "cooldown": 120
}
```

| Phần | Ý nghĩa |
|---|---|
| `trigger` | Chỉ kích hoạt ở **sườn lên** (từ sai chuyển sang đúng), nên luật không chạy lặp lại mỗi lần cảm biến gửi số liệu. Có 3 dạng: điều kiện thiết bị, `{"at":"23:00"}`, `{"mode":"away"}`. Thêm `"for": 120` để yêu cầu điều kiện giữ nguyên 120 giây. |
| `conditions` | Tất cả phải đúng: `device` · `mode` · `time: {"after":"18:00","before":"06:00"}` |
| `actions` | Chạy tuần tự: `{"device":…,"set":…}` · `{"type":"light","room"?,"except"?,"set":…}` · `{"scene":…}` · `{"mode":…}` · `{"notify":…,"level":…}` · `{"delay":giây}` |
| `cooldown` | Số giây tối thiểu giữa 2 lần chạy |

Trong `notify`, có thể chèn giá trị từ thiết bị đã kích hoạt luật, ví dụ `{temperature}`, `{ppm}`.

### Luật có sẵn

| Luật | Kích hoạt khi | Hành động |
|---|---|---|
| Phòng khách nóng | > 31°C, đang ở nhà, điều hòa tắt | Bật điều hòa 26°C |
| Rò rỉ gas | Cảm biến gas báo động | Ngắt bếp điện, bật quạt hút số 3, cảnh báo đỏ |
| Đèn hiên | Có chuyển động ở lối vào, 17:30–06:00 | Bật đèn hiên 2 phút |
| Xâm nhập | Do **hệ thống an ninh** xử lý (không còn là luật): cửa mở → chờ nhập PIN, chuyển động khi vắng nhà → báo động ngay | Cảnh báo đỏ, bật toàn bộ đèn — xem [AN_NINH.md](docs/AN_NINH.md) |
| Tiết kiệm điện | Phòng khách không có chuyển động 2 phút, **và TV đang tắt** (đang xem TV/phim thì không tắt) | Tắt đèn và quạt |
| Quên khóa cửa | 23:00, cửa chưa khóa | Tự khóa cửa, cảnh báo |
| [ESP32] Lab nóng / mát | > 30°C / < 29°C | Bật / tắt relay quạt (chênh 1°C để relay không bật tắt liên tục) |
| [ESP32] Chuyển động | PIR phát hiện | Bật relay đèn 30 giây |
| [ESP32] Gas | MQ-2 vượt ngưỡng | Bật quạt, cảnh báo đỏ |

### Kịch bản (`backend/config/scenes.json`)

| Kịch bản | Hành động |
|---|---|
| 🏠 **Về nhà** | Chế độ *Ở nhà*, mở khóa, bật đèn phòng khách, mở rèm, bật điều hòa 26°C |
| 🚪 **Ra khỏi nhà** | Tắt mọi đèn/quạt/điều hòa và mọi ổ cắm (TV, **bếp điện**), đóng rèm, khóa cửa, chờ 3 giây rồi chuyển sang *Vắng nhà* |
| 🌙 **Đi ngủ** | Chế độ *Ban đêm*, chỉ để đèn ngủ 10%, điều hòa phòng ngủ 27°C, tắt điều hòa phòng khách, quạt và mọi ổ cắm (TV, **bếp điện**), đóng rèm, khóa cửa |
| ☀️ **Buổi sáng** | Chế độ *Ở nhà*, mở rèm, tắt đèn ngủ, tắt điều hòa phòng ngủ |
| 🎬 **Xem phim** | Đèn phòng khách 15%, đóng rèm, bật TV, điều hòa 25°C (không đổi chế độ nhà) |

Bật/tắt luật trên dashboard được lưu thẳng vào `backend/config/rules.json`. Nếu sửa file bằng tay thì cần khởi động lại engine.

**Quy tắc chạy kịch bản:**
- Chạy kịch bản mới (hoặc tự chọn một chế độ) sẽ **hủy kịch bản cũ đang chạy dở**; ví dụ bấm *Ra khỏi nhà* rồi *Về nhà* ngay thì chế độ cuối là *Ở nhà*, không bị ghi đè sang *Vắng nhà*.
- Lệnh chọn theo loại thiết bị bỏ qua thiết bị đang offline; cuối kịch bản dashboard nhận **cảnh báo** liệt kê thiết bị chưa điều khiển được (mức *nghiêm trọng* nếu là khóa cửa).
- Kịch bản hoặc chế độ không tồn tại cũng được báo lên dashboard.
- **Tự chọn chế độ = chạy hẳn kịch bản tương ứng** (khai báo bằng `"for_mode"` trong `backend/config/scenes.json`): *Ở nhà* → "Về nhà", *Vắng nhà* → "Ra khỏi nhà", *Ban đêm* → "Đi ngủ". Chọn lại chế độ đang dùng thì không điều khiển thiết bị. Chỉ áp dụng khi **người dùng** chọn chế độ; kịch bản và luật tự đổi chế độ không kích hoạt thêm kịch bản (không chạy lặp). Lưu ý: *Vắng nhà* đổi chế độ sau khoảng 3 giây (chờ khóa cửa xong), nên nút chế độ sáng lên chậm hơn.
- **Thêm kịch bản riêng:** trang **Kịch bản** có nút **＋ Thêm kịch bản**. Form cho ghép các bước: điều khiển một thiết bị, điều khiển cả nhóm thiết bị (theo loại, theo phòng), đổi chế độ, chờ N giây, gửi thông báo. Dashboard gửi `{"add": {name, icon, actions}}` lên `home/_auto/scene/set`; engine kiểm tra lại (`backend/services/scene_validation.py`: chỉ nhận đúng các khóa lệnh cho phép, chặn `action: crash`, `from`…), lưu vào `backend/config/scenes.custom.json` (file riêng, `scenes.json` không bị định dạng lại), rồi phát lại danh sách nên nút mới hiện ở Trang chủ, Thiết bị và Kịch bản. Kịch bản riêng chạy qua cùng bộ máy với kịch bản có sẵn (hủy khi có kịch bản mới, báo thiết bị offline). Tối đa 30 kịch bản riêng, 30 bước mỗi kịch bản. Ở chế độ Demo kịch bản chỉ lưu trong bộ nhớ trang. Chưa có nút sửa/xóa: xóa bằng cách sửa `scenes.custom.json` rồi khởi động lại automation.
- Kiểm thử logic: `python -m unittest backend.tests.test_scenes -v`.

> Chế độ Demo dùng **bản sao** các luật và kịch bản này, nằm trong `frontend/mock/demo.js`.
> Sửa `rules.json` thì nhớ sửa cả ở đó.

---

## 7. ESP32 thật

### Linh kiện & đấu dây

| Linh kiện | Chân ESP32 | Ghi chú |
|---|---|---|
| DHT22 (DATA) | GPIO 4 | Cần trở kéo lên 10k nếu dùng cảm biến trần (không có module) |
| Relay kênh 1 — đèn | GPIO 26 | Đa số module kích ở mức thấp (`RELAY_ACTIVE_LOW true`) |
| Relay kênh 2 — quạt | GPIO 27 | |
| PIR HC-SR501 (OUT) | GPIO 14 | Vặn biến trở thời gian giữ về mức nhỏ nhất |
| Công tắc từ (reed) | GPIO 13 ↔ GND | Dùng `INPUT_PULLUP` |
| MQ-2 (AO) | GPIO 34 | **Bắt buộc có cầu phân áp**: MQ-2 nuôi 5V nhưng ADC của ESP32 chỉ chịu tối đa 3,3V |
| Nút nhấn | GPIO 0 (nút BOOT có sẵn) | Bật/tắt đèn tại chỗ, trạng thái tự đồng bộ lên dashboard |

### Nạp code

1. Arduino IDE: cài board **esp32** (Espressif) và các thư viện **PubSubClient**, **DHT sensor library**
   (kèm *Adafruit Unified Sensor*), **ArduinoJson** v7.
2. Trong `firmware/esp32/esp32_smarthome_node/`, **copy `secrets.example.h` thành `secrets.h`** rồi điền:
   - `WIFI_SSID`, `WIFI_PASS`
   - `MQTT_HOST`: IP LAN của máy chạy Mosquitto (xem bằng `ipconfig` / `ip a`)

   File `secrets.h` đã nằm trong `.gitignore`, nên mật khẩu WiFi của mỗi người không bị đưa lên GitHub.
   Nếu thiếu file này, Arduino IDE sẽ báo lỗi `secrets.h: No such file or directory`.
3. Mở `esp32_smarthome_node.ino`, đặt `#define USE_... 0` cho linh kiện bạn không có.
4. Nạp code và mở Serial Monitor ở 115200. Phòng **Lab (ESP32)** sẽ tự xuất hiện trên dashboard.

> ⚠️ **An toàn:** relay đóng cắt điện 220V rất nguy hiểm. Khi demo nên dùng đèn LED hoặc quạt 5–12V,
> hoặc chỉ cần nghe tiếng relay "tách". Ngưỡng ppm của MQ-2 chỉ là ước lượng thô từ ADC, chưa hiệu chuẩn.
>
> PubSubClient chỉ publish được QoS 0 (subscribe thì được QoS 1). LWT vẫn là QoS 1 + retain.

---

## 8. Tham chiếu lệnh

### Tham số các script

| Script | Tham số hay dùng |
|---|---|
| `backend/run_simulator.py` | `--rooms living,kitchen` chỉ chạy vài phòng · `--qos 0/1/2` · `--keepalive 10` · `--interval 5` chu kỳ gửi số liệu cảm biến · `--revive 20` · `--no-random` tắt chuyển động ngẫu nhiên · `--quiet` / `--verbose` |
| `backend/run_automation.py` | `--rules file.json` · `--scenes file.json` · `--client-id` |
| `backend/run_logger.py` | `--report` in báo cáo · `--export file.csv --table messages\|climate\|energy\|commands` · `--db` |
| Chung | `--host` · `--port` · `--prefix` (mặc định `home`) · `--username` / `--password` (hoặc biến môi trường `MQTT_HOST`, `MQTT_PORT`, `MQTT_USER`, `MQTT_PASS`) |
| Dashboard (URL) | `?broker=ws://192.168.1.10:9001` · `&prefix=home` · `&demo=1` |

### Thử bằng `mosquitto_pub` / `mosquitto_sub`

```bash
mosquitto_sub -h localhost -t 'home/#' -v                         # xem mọi message
mosquitto_sub -h localhost -t 'home/+/+/set' -v                   # chỉ xem lệnh: ai điều khiển gì
mosquitto_pub -h localhost -t 'home/living/light/set' -q 1 -m '{"on":true,"brightness":30}'
mosquitto_pub -h localhost -t 'home/_auto/scene/set'  -q 1 -m '{"scene":"sleep"}'
mosquitto_pub -h localhost -t 'home/kitchen/gas/set'  -q 1 -m '{"action":"trigger"}'
mosquitto_pub -h localhost -t 'home/living/fan/status' -r -n      # xóa retained → thẻ biến mất
```

### Dùng broker công cộng

Đổi prefix để không trùng với nhóm khác:

```bash
python backend/run_simulator.py      --host test.mosquitto.org --prefix nhom7_home
python backend/run_automation.py --host test.mosquitto.org --prefix nhom7_home
# Dashboard: broker = wss://test.mosquitto.org:8081 , prefix = nhom7_home
```

---

## 9. Kịch bản thuyết trình (~10 phút)

| # | Nội dung | Thao tác |
|---|---|---|
| 1 | **Kiến trúc** (1') | Sơ đồ và bảng topic. Nhấn mạnh: các thành phần không biết nhau, chỉ biết broker. |
| 2 | **Discovery & retained** (1') | Chạy `backend/run_simulator.py`: các phòng tự xuất hiện. F5 dashboard: trạng thái hiện ngay (Retain ✓). |
| 3 | **Điều khiển 2 chiều** (1.5') | Bật đèn, kéo độ sáng, chỉnh điều hòa; chỉ trên Message log `…/set` (vàng) rồi đến `…/state`. Bấm nút BOOT trên ESP32: dashboard cập nhật theo. |
| 4 | **Automation** (2') | Bấm **Nắng nóng** ở phòng khách: điều hòa tự bật, nhiệt độ hạ dần trên biểu đồ. Bấm **Rò rỉ gas**: cảnh báo đỏ, bếp ngắt, quạt hút bật. Với ESP32: nắm tay vào DHT22, relay quạt đóng. |
| 5 | **Kịch bản & an ninh** (1.5') | **Ra khỏi nhà**: mọi thứ tắt, cửa khóa, chuyển *Vắng nhà*, an ninh đếm ngược rồi canh gác. Bấm **Mở cửa**: hộp nhập PIN hiện ra; không nhập kịp → **BÁO ĐỘNG**, toàn bộ đèn bật. Nhập PIN `1234` → tắt, tự chạy *Về nhà*. |
| 6 | **LWT** (1.5') | **Mất điện** một thiết bị: *Offline · LWT* rồi tự online lại. Rút điện ESP32: cả phòng Lab offline. Ctrl+C automation: dashboard thấy engine offline. |
| 7 | **Persistent session** (1') | Tắt logger 30 giây, bật lại: `session_present=True` và `↺ nhận bù`. Kết thúc bằng `backend/run_logger.py --report`. |

**Mẹo:** chạy `backend/run_simulator.py --no-random` để chuyển động ngẫu nhiên không làm rối demo, và luôn mở sẵn
một tab `?demo=1` để dự phòng.

---

## 10. Xử lý sự cố

| Hiện tượng | Nguyên nhân & cách xử lý |
|---|---|
| Dashboard báo *Mất kết nối broker* | Broker chưa chạy hoặc chưa mở cổng 9001 (WebSocket). Kiểm tra `docker compose ps`, hoặc chạy `mosquitto -c infra/broker/mosquitto.conf -v`. |
| *Không tải được MQTT.js* | Máy không có Internet nên không tải được thư viện từ CDN. Tải `mqtt.min.js` và `chart.umd.min.js` về thư mục `frontend/` rồi sửa 2 thẻ `<script>`. |
| ESP32 báo `lỗi rc=-2` | Không tới được broker: sai `MQTT_HOST`, ESP32 và máy không cùng mạng, hoặc firewall chặn cổng 1883 (Windows: cho phép `mosquitto.exe` qua Windows Defender Firewall). |
| ESP32 báo `lỗi rc=5` | Broker đang bật xác thực: điền `MQTT_USER` / `MQTT_PASS`. |
| Kịch bản / chế độ bị mờ | Automation engine chưa chạy: `python backend/run_automation.py`. |
| Thiết bị cũ không biến mất | Retained `status` vẫn còn trên broker. Xóa bằng `mosquitto_pub -t 'home/<phòng>/<id>/status' -r -n`. |
| Logger không "nhận bù" | Sensor phải publish QoS ≥ 1 (mặc định `--qos 1`), logger phải giữ nguyên `--client-id`, và broker không được khởi động lại trong lúc logger tắt (trừ khi bật persistence). |
| `ModuleNotFoundError: paho` | Chạy `pip install -r backend/requirements.txt`. |
| Lỗi tiếng Việt trên terminal Windows | Chạy `chcp 65001` hoặc đặt biến môi trường `PYTHONIOENCODING=utf-8`. |

---

## 11. Hướng mở rộng

- **Bảo mật:** bật xác thực + ACL (`infra/broker/acl.conf` có sẵn quyền cho từng loại client); TLS (8883 / wss 8443) bằng chứng chỉ tự ký **đã có**, xem [docs/TLS.md](docs/TLS.md).
- **Dữ liệu:** nạp `backend/data/smarthome.db` (các view `climate`, `energy`, `commands`) vào Grafana; hoặc thay SQLite bằng InfluxDB.
- **MQTT v5:** message expiry cho lệnh; response topic để thiết bị xác nhận lệnh; shared subscription `$share/loggers/home/#` để chạy nhiều logger song song.
- **Tích hợp:** chuyển `status` sang định dạng MQTT Discovery để Home Assistant tự nhận thiết bị.
- **Thông báo:** gửi cảnh báo `critical` qua Telegram bot hoặc email.
