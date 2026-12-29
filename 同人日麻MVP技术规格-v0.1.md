# 同人日麻 · 联机 MVP 技术规格 v0.1

- 版本：v0.1
- 定位：4 人房间制、服务端权威、零账号的日麻联机底座；美术与演出由同人化层自由替换
- 规则基线：雀魂段位战参数（4 人半荘/東風），不含段位、PT、战绩
- 配套文档：`学园偶像大进击-策划案-v0.44.md`（现有单文件前端与 `audio/` 资源可复用）

---

## 一、目标与非目标

### 1.1 必须做到（MVP 验收线）

| # | 目标 |
|---|---|
| 1 | 4 位朋友凭 4 位房间码建房、加入、换座、开局 |
| 2 | 完整打完一个東風局（东 1–东 4，含连庄）并给出点数排名 |
| 3 | 吃 / 碰 / 明杠 / 暗杠 / 加杠 / 立直 / 和牌 / 流局全部正确 |
| 4 | 役种、番、符、点数、供托、本场、振听判定正确 |
| 5 | 刷新页面或短暂断网后 3 秒内回到原座位，手牌一致 |
| 6 | 任何客户端都拿不到其他三家的手牌（抓包可验证） |
| 7 | 断线超时自动托管，不卡死整局 |

### 1.2 明确不做（第一版）

账号、注册、段位、PT、Umahane 结算、排行榜、匹配、观战、回放、聊天表情、AI 补位、三麻、赤宝变更、流局满贯、切り上げ満貫。

---

## 二、系统架构

```
浏览器（同人化 UI）                 Node.js 进程
┌────────────────────┐    ws     ┌──────────────────────────┐
│ 渲染 / 动画 / 音效  │ ◀──────▶ │ 房间表 + 规则内核 + 牌山  │
│ 只持自己的手牌      │  JSON    │ 全部判定与结算在服务端     │
└────────────────────┘           └──────────────────────────┘
```

三条硬约束：

1. **状态只在服务端**。客户端从不持有全局牌局状态，只持有 `publicView(state, seat)` 的结果。
2. **前端只发意图**（"我要打 3m"），不发结果。
3. **不向客户端发送他人手牌**——由服务端单一的 `publicView()` 出口保证，代码里不存在"把整个 state 直接 JSON 发出去"的路径。

### 2.1 为什么不用现有的 MQTT

MQTT 适合无隐藏信息的广播（现有桌游），但日麻是严格回合制 + 手牌私有。服务端权威后，`ws` 单连接即可完成全部通信，比广播模型更简单，也避免公共 broker 的延迟与稳定性问题。

### 2.2 前端托管

- **开发期 / MVP 推荐**：由 Node 服务端直接托管前端静态文件（同源、零 CORS、`shared/engine` 可直接 `import`）。
- 若要继续用 GitHub Pages：前端可留在 Pages，但 `shared/engine` 需要打包内联，且 WebSocket 指向独立服务端域名。

---

## 三、规则配置

所有开关集中在一个 `config` 对象，**不同模式只换配置，不换代码**。

```js
const DEFAULT_CONFIG = {
  mode: 'tonpuu',            // 'tonpuu' 東風 | 'hanchan' 半荘(二期)
  playerCount: 4,
  startScore: 25000,
  returnScore: 30000,        // 返点，オカ归一位
  akaDora: { m: 1, p: 1, s: 1 },
  kuitan: true,              // 食い断
  atozuke: true,             // 後付け
  ippatsu: true,
  uraDora: true,
  kanUraDora: true,
  nagashiMangan: false,      // 流局满贯（不做）
  kiriageMangan: false,      // 切り上げ満貫（不做）
  abortiveDraw: {
    kyuushuKyuuhai: true,    // 九种九牌
    suufonRenda: true,       // 四风连打
    suuchaRiichi: true,      // 四家立直
    sanchahou: true,         // 三家和了 → 流局
  },
  doubleRon: 'head_bump',    // 'head_bump' 头跳（只算最近一家） | 'all' 双响全算
  pao: true,                 // 包（大三元/大四喜/字一色/四杠子）
  tobi: true,                // 任一家 < 0 立即终局
  turnTimeoutMs: 15000,      // 出牌超时 → 托管切摸到的牌
  callWindowMs: 3000,        // 鸣牌/和牌窗口
  animMaxMs: 2500,           // 单次动画 pause 上限
  reconnectGraceMs: 120000,  // 掉线保留座位时长
};
```

> 规则细节有争议时，**以本文档 + 配置项为准**，不在代码里写死分支。

---

## 四、数据结构

### 4.1 牌

| 项 | 表示 | 示例 |
|---|---|---|
| 数牌 | `1m`–`9m`、`1p`–`9p`、`1s`–`9s` | `"5p"` |
| 赤宝 | `0m` / `0p` / `0s`（即赤 5） | `"0s"` |
| 字牌 | `1z` 东 `2z` 南 `3z` 西 `4z` 北 `5z` 白 `6z` 发 `7z` 中 | `"1z"` |

手牌为字符串数组，前端展示时排序，服务端内部保留摸牌顺序（用于自摸/暗杠判定）。

### 4.2 副露

```json
{ "type": "chi", "tiles": ["3m","4m","5m"], "called": "3m", "from": 2 }
{ "type": "pon", "tiles": ["7p","7p","7p"], "called": "7p", "from": 1 }
{ "type": "kan_open",  "tiles": ["2s","2s","2s","2s"], "called": "2s", "from": 3 }
{ "type": "kan_closed","tiles": ["6m","6m","6m","6m"], "called": null,  "from": null }
{ "type": "kan_added", "tiles": ["9p","9p","9p","9p"], "called": null,  "from": null }
```

### 4.3 牌河 / 对局

```js
discard = { tile: '3m', tsumogiri: false, riichi: true, called: false }
round   = { bakaze: 1, kyoku: 2, honba: 0, riichiSticks: 1, dealerSeat: 1 }
player  = { seat, name, hand: [], melds: [], river: [], score: 25000,
            riichi: false, ippatsu: false, furiten: { discard:false, temporary:false, riichi:false } }
```

### 4.4 座位与风

座次固定 `0..3`，`dealerSeat` 为当前亲家。自风 = `(seat - dealerSeat + 4) % 4`，0 东 / 1 南 / 2 西 / 3 北。场风由 `bakaze` 决定（東風局恒为东）。

---

## 五、房间与身份（零账号）

### 5.1 生命周期

```
创建房间 → 等待(2~4人) → 全员 ready → 对局中 → 终局 → 房间销毁
```

- 房间码：4 位大写字母数字，进程内唯一，房间销毁后回收。
- 房间状态全部在内存，无数据库。进程重启 = 所有房间丢失（朋友局可接受，写入文档即可）。

### 5.2 身份 = 本地 token

- 客户端首次进入生成 32 位随机 `token`，存 `localStorage['llmj.token']`。
- 服务端维护 `token → { roomId, seat }`。
- 作用只有一个：**认回座位**。不是账号，不跨房间复用，不做安全校验强度要求。

### 5.3 重连流程

```
ws 断 → 客户端指数退避重连(0.5s/1s/2s/4s, 上限 5s)
连上后 → 发 session.resume{ token }
服务端 → session.expired { token 失效 } 或
        room.state + sync.state（含自己的手牌）
```

掉线期间服务端行为：

| 掉线者状态 | 服务端动作 |
|---|---|
| 轮到他出牌 | 等待 `turnTimeoutMs` 后自动切摸到的牌 |
| 有鸣牌窗口 | 窗口照常计时，超时视为 pass |
| 其他 | 无动作，座位保留 `reconnectGraceMs` |
| 超时未回 | 标记 `disconnected`，仍按托管继续打（不踢出，允许随时回来） |

---

## 六、对局状态机

```
WAITING
   │ 4人 ready + game.start
   ▼
DEALING ──► TURN_DRAW ◄──────────────────────┐
              │ 摸牌 / 岭上摸牌                │
              ▼                              │
         TURN_DISCARD ──超时托管──┐           │
              │ 出牌             │           │
              ▼                  │           │
         CALL_WINDOW (3s) ◄──────┘           │
           │        │                        │
   无人响应 │        │ 有人鸣牌                │
           │        ├──► MELD ──► TURN_DISCARD│
           │        ├──► KAN_DRAW ────────────┘
           │        └──► AGARI ──► ROUND_END
           ▼
      TURN_DRAW(下家)

牌山耗尽 ──► RYUUKYOKU ──► ROUND_END
途中流局 ──► RYUUKYOKU ──► ROUND_END
自摸/荣和 ──► AGARI ─────► ROUND_END

ROUND_END ──连庄/进局──► DEALING
ROUND_END ──终局──────► GAME_END
```

**正交状态 `PAUSED`**：任何时刻可被服务端置位（和牌动画 / 断线 / 玩家请求暂停），冻结所有 deadline，记录剩余毫秒，`resume` 时恢复。PAUSED 期间只接受 `anim.done` 与 `pong`。

### 6.1 一局内的顺序细节

1. 洗牌（`seed` 决定，见 §10）→ 配牌 13×4 → 亲家先摸第 53 张 → 翻宝牌指示牌。
2. 每次摸牌后：先判自摸（含岭上开花、抢杠另算），再等出牌。
3. 立直条件：门清、听牌、点数 ≥ 1000、牌山剩余 ≥ 4 张、未立直。
4. 杠后：从岭上摸牌，翻新的宝牌指示牌；暗杠/加杠有抢杠窗口（`callWindowMs`）。
5. 荒牌流局：牌山剩 0 张（14 张王牌不动）→ 听牌者收 3000，未听牌者各付 1000。

---

## 七、通信协议

### 7.1 信封

```json
{ "v": 1, "type": "discard", "seq": 42, "rid": "A7K2", "ts": 1730000000000, "data": { } }
```

- `seq`：房间内单增，客户端发现跳号 → 发 `sync.request` 拉全量。
- `rid`：房间码。`ts`：服务端毫秒时间戳，仅用于调试。
- 所有 C→S 意图带 `cid`（客户端自增），服务端在 `ack` 中回带，便于对账。

### 7.2 客户端 → 服务端

| type | data | 说明 |
|---|---|---|
| `room.create` | `{ name }` | → `room.joined` |
| `room.join` | `{ code, name, token? }` | `token` 存在则尝试认回座位 |
| `room.leave` | `{}` | 主动退出，座位空出 |
| `room.swap` | `{ seat }` | 仅 WAITING 阶段 |
| `room.ready` | `{ ready }` | |
| `game.start` | `{}` | 仅房主 + 全员 ready |
| `session.resume` | `{ token }` | 首帧发送 |
| `act.discard` | `{ tile, tsumogiri? }` | `tile` 必须在自己手牌内 |
| `act.riichi` | `{ tile }` | 宣言 + 切牌一步完成 |
| `act.chi` | `{ tiles:[3], called }` | 仅下家 |
| `act.pon` | `{ called }` | |
| `act.kan` | `{ kind, tile }` | `kind: open\|closed\|added` |
| `act.tsumo` | `{}` | 自摸宣言 |
| `act.ron` | `{}` | 荣和宣言 |
| `act.pass` | `{}` | 放弃鸣牌/和牌 |
| `act.kyuushu` | `{}` | 九种九牌宣言 |
| `anim.done` | `{ ackId, skipped? }` | 动画结束 / 跳过 |
| `sync.request` | `{ fromSeq }` | |
| `ping` | `{}` | 每 10s，服务端回 `pong` |

### 7.3 服务端 → 客户端

| type | data | 可见性 |
|---|---|---|
| `room.joined` | `{ code, seat, token, players:[{seat,name,ready}] }` | 本人 |
| `room.state` | 同上全量快照 | 全员 |
| `room.updated` | `{ players }` | 全员 |
| `game.start` | `{ mode, config }` | 全员 |
| `round.start` | `{ round, doraIndicators:[], hands?:… }` | 全员（不含他人手牌） |
| `hand.update` | `{ hand, drawn? }` | **仅本人** |
| `turn.start` | `{ seat, remaining, canTsumo }` | 全员 |
| `discard` | `{ seat, tile, tsumogiri, riichi }` | 全员 |
| `call.available` | `{ options:[…], deadline }` | **仅可行动者** |
| `meld` | `{ seat, meld }` | 全员 |
| `riichi.declare` | `{ seat, score }` | 全员 |
| `dora.reveal` | `{ indicator, isKan }` | 全员 |
| `agari` | `{ winners:[{seat, yaku, han, fu, points, deltas}], hands, ura }` | 全员（结算后公开手牌） |
| `ryuukyoku` | `{ kind, tenpai, deltas }` | 全员 |
| `round.end` | `{ scores, next }` | 全员 |
| `game.end` | `{ ranking }` | 全员 |
| `pause` / `resume` | `{ ackId, reason, maxMs }` / `{ ackId }` | 全员 |
| `sync.state` | 全量脱敏快照 | 本人 |
| `error` | `{ code, msg, cid? }` | 本人 |

牌面示例：

```json
{ "v":1,"type":"call.available","seq":57,"rid":"A7K2",
  "data":{ "options":[{"kind":"pon","called":"3m"},{"kind":"ron"}],
           "deadline":1730000003000 } }
```

### 7.4 可见性矩阵

| 信息 | 自己 | 其他玩家 | 服务端 |
|---|---|---|---|
| 自己手牌 | ✅ | ❌ 永不发送 | ✅ |
| 他人手牌 | 终局后公开 | 终局后公开 | ✅ |
| 牌河 / 副露 / 点数 | ✅ | ✅ | ✅ |
| 牌山顺序 | ❌ | ❌ | ✅ |
| 宝牌指示牌 / 里宝 | ✅（里宝仅和牌后） | ✅ | ✅ |
| 他人听牌信息 | ❌ | ❌ | ✅ |

---

## 八、五个必须定死的边界

### 8.1 断线重连

见 §5.3。要点：**座位由 token 认领，不由连接认领**；重连一律走 `sync.state` 全量快照，不做增量重放。

### 8.2 鸣牌优先级

一张牌打出后开 `CALL_WINDOW`，向所有可行动者私发 `call.available`，**等全部窗口返回或超时**后一次性判定（简化且无歧义）。

判定优先级（高 → 低）：

1. 荣和（多家按 §8.3）
2. 碰 / 明杠
3. 吃（仅下家）

同级多人可行动时，按打牌者下家起顺时针距离近者优先。判定后向落选者私发 `error{ code:'CALL_LOST' }`（仅提示，不计入协议错误）。

### 8.3 多家和牌

`config.doubleRon` 决定：

- `head_bump`（默认）：只算离放铳者最近的一家荣和，其余不发点。
- `all`：所有荣和者都成立，按"打牌者下家起顺时针"顺序依次结算；放铳者点数可为负。
- 三家同时荣和且 `sanchahou = true` → 按途中流局处理，不放铳。

亲家含在荣和者内 → 连庄。

### 8.4 时钟与动画暂停

- **所有 deadline 只在服务端计算**，客户端仅做倒计时显示（容忍 ±300ms）。
- 和牌立绘等长动画：服务端发 `pause{ackId, reason:'agari_anim', maxMs:2500}` → 客户端播 → 播完/跳过发 `anim.done{ackId}` → 服务端 `resume`。
- **超时强制 resume**：`maxMs` 到点服务端自动恢复，防止有人不点跳过卡住全场。
- 跳过只影响本地播放，不改变服务端状态。

### 8.5 房主退出与房间消亡

| 场景 | 处理 |
|---|---|
| 房主在 WAITING 退出 | 房间销毁，广播 `room.state{ closed:true }` |
| 房主在对局中退出 | 房主转移给 seat 最小的在线玩家；原座位转为托管 |
| 全员掉线 | 保留房间 `reconnectGraceMs`，超时销毁 |
| 对局中主动 `room.leave` | 该座位永久托管（自动切牌/自动 pass），不中断对局 |

---

## 九、结算规则（MVP 范围）

### 9.1 役种

| 番数 | 役种 |
|---|---|
| 1 番 | 立直、一发、门前清自摸、平和、断幺九、一杯口、役牌（白發中/场风/自风）、岭上开花、抢杠、海底摸月、河底捞鱼 |
| 2 番 | 双立直、三色同顺、一气通贯、混全带幺九（食下 1）、七对子、对对和、三暗刻、三杠子、小三元、混老头、三色同刻 |
| 3 番 | 二杯口、纯全带幺九（食下 2）、混一色（食下 2） |
| 6 番 | 清一色（食下 5） |
| 役满 | 国士无双（十三面）、四暗刻（单骑）、大三元、小四喜、大四喜、字一色、绿一色、清老头、九莲宝灯（纯正）、天和、地和、四杠子 |

### 9.2 符

底 20 符；门清荣和 +10；自摸 +2；雀头（役牌/连风）+2；待ち（边张/嵌张/单骑）+2；刻子（中张 2 / 幺九 4，暗刻 ×2）；杠（中张 8 / 幺九 16，暗杠 ×2）；七对子 25 符；平和自摸 20 符。**不足 10 符进位**。

### 9.3 点数

基本点 = `符 × 2^(2 + 番)`；子荣 = ×4，亲荣 = ×6；子自摸 = 子付 ×1 / 亲付 ×2；亲自摸 = 每家 ×2。100 点未满进位。

| 等级 | 子荣/子自摸合计 | 亲荣/亲自摸合计 |
|---|---|---|
| 満貫 | 8000 | 12000 |
| 跳満 | 12000 | 18000 |
| 倍満 | 16000 | 24000 |
| 三倍満 | 24000 | 36000 |
| 役満 | 32000 | 48000 |

### 9.4 供托与本场

- 立直棒 1000，和牌者收取全部供托。
- 本场：荣和时放铳者付 `300 × 本场`；自摸时每家付 `100 × 本场`。
- 返点 30000 与起始 25000 的差（オカ）归一位；MVP 排名**只看最终点数**，`tobi = true` 时任一家 < 0 立即终局。

---

## 十、内核接口

内核是纯逻辑，不碰网络、不碰 UI，**前后端共用同一份代码**。

```js
// shared/engine/game.js
export function createGame(config, seed)          // → GameState
export function startRound(state)                 // → { state, events }
export function legalActions(state, seat)         // → Action[]
export function applyAction(state, seat, action)  // → { state, events, error? }
export function publicView(state, seat)            // → View（脱敏，唯一对外出口）
```

禁止在服务端出现 `JSON.stringify(state)` 直发客户端的用法；所有下发必须经过 `publicView`。

### 10.1 动作定义

```js
{ type:'discard', tile:'3m', tsumogiri:false }
{ type:'riichi',  tile:'3m' }
{ type:'chi',  tiles:['3m','4m','5m'], called:'4m' }
{ type:'pon',  called:'3m' }
{ type:'kan',  kind:'open'|'closed'|'added', tile:'3m' }
{ type:'tsumo' }  { type:'ron' }  { type:'pass' }
{ type:'kyuushu' }
```

### 10.2 可复用子模块

```js
shanten(hand, melds)            // → number
waits(hand, melds)              // → Tile[]
score(hand, melds, ctx)         // → { yaku:[], han, fu, points }
isFuriten(state, seat)          // → boolean
```

`shanten` / `waits` / `score` 是唯一值得接现成库的部分（Python `mahjong` 类库有等价实现可参考）；对局流程、振听状态、流局判定建议自己写，因为要严格贴合本文档的事件顺序。

### 10.3 确定性

`seed` 决定洗牌顺序，`createGame(config, seed)` 必须完全可复现。这带来两个好处：单元测试可固定牌局，后期录 `seed + 动作流` 就是回放。

---

## 十一、目录结构

```
/server
  index.js         ws 入口、连接与心跳
  room.js          房间表、座位、token、重连
  protocol.js      事件常量、入参校验
  timer.js         deadline / pause / 托管
/shared
  engine/
    tiles.js       牌工具、排序
    shanten.js     向听
    yaku.js        役种判定
    score.js       符与点数
    game.js        状态机（createGame/applyAction）
  protocol.d.ts    事件类型定义
/web
  index.html       同人化前端（单文件起步，可按现有项目结构）
```

---

## 十二、同人化接入点（动画与 pause 握手）

这一层就是你要花预算的地方，协议已经预留好挂点：

| 服务端事件 | 前端演出 | 需不需要 pause |
|---|---|---|
| `round.start` | 洗牌/发牌演出、开局 BGM | 否（可与 `turn.start` 重叠） |
| `turn.start` | 当前玩家高亮、摸牌音 | 否 |
| `discard` | 飞牌动画、牌河落点 | 否（`call.available` 已在计时） |
| `call.available` | 吃/碰/杠/和 按钮浮出 + 3s 倒计时 | 否 |
| `riichi.declare` | 立直棒落桌、切立直 BGM | 否 |
| `dora.reveal` | 翻宝牌 | 否 |
| `agari` | **角色立绘插入** | **是**（`maxMs:2500`） |
| `ryuukyoku` | 流局演出 | 可选 |
| `round.end` / `game.end` | 结算画面 | 是（`maxMs` 由前端声明，上限 8000） |

音乐优先级（避免四家 BGM 打架）：`agari > riichi > 常规对局 BGM`，切换一律 60–120ms 交叉淡入淡出，不硬切。

美术替换只需改资源与主题配置，不改协议——牌桌、牌背、牌面图集、立绘、音效全部走一张 `theme` 配置表。

---

## 十三、验收清单

- [ ] 4 人建房 → 输码加入 → 换座 → 全员 ready → 开局
- [ ] 打完一个東風局，点数守恒，排名正确
- [ ] 吃/碰/明杠/暗杠/加杠 全部可执行且番符正确
- [ ] 立直（含一发、里宝、振听）行为正确
- [ ] 荒牌流局、九种九牌、四风连打、四家立直 均可触发
- [ ] 一炮多响按 `doubleRon` 配置结算
- [ ] 抓包确认：任何时刻收不到他人手牌
- [ ] 比赛中刷新页面 → 3 秒内回座位、手牌一致
- [ ] 掉线超时自动托管，对局不卡死
- [ ] 服务端重启后客户端给出明确提示（房间已失效）而非静默卡住

---

## 十四、二期（不在本版）

AI 补位（让 1~3 人也能开）、观战、半荘模式、聊天与表情、战绩与回放、友人战自定义规则面板、三麻、段位 PT。

---

## 十五、已知取舍

| 取舍 | 原因 | 代价 |
|---|---|---|
| 鸣牌判定等全部窗口关闭 | 实现简单、无竞态 | 峰值多等最多 3s |
| 状态全在内存、无持久化 | 零数据库成本 | 进程重启丢局 |
| 掉线只托管不踢出 | 朋友局更宽容 | 长期挂机占座 |
| 结算只看点数、无 Uma | 同人局不需要 | 一位收益感偏弱 |
| 不做切り上げ満貫 | 减少边界争议 | 4 番 30 符按 7700/11600 |
