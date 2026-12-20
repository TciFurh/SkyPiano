# Sky Piano

光遇（Sky: Children of the Light）PC 版自动弹琴工具。读 SkyStudio 格式曲谱，通过 Win32 `SendInput` 把按键送进游戏窗口，不注入进程、不读内存、不改客户端。界面按 Apple HIG 与 Liquid Glass 规范实现，黑白单色。

> Gitee 与 GitHub 双平台同步发布，两边内容一致。

## 功能

- **自动演奏** — 播放前按进程名定位光遇并置顶，切不过去就不开始；演奏中失焦即暂停，避免按键打进聊天框
- **曲库管理** — 全部 / 收藏 / 最近 / 歌单，悬停看音符数、时长、BPM、声部；支持按名称 / 时长 / BPM / 音符数排序；带曲库索引缓存，曲目多也能秒开；支持拖拽导入曲谱 / MIDI / 文件夹
- **播放行为** — 点播放条药丸展开菜单：一个总开关 + 单曲循环 / 顺序播放 / 随机播放三选一，设置页同样可调；悬浮条实时显示 `顺序 399/1588`、`随机 2/1588` 这样的进度
- **进度与定量停止** — 播放条可拖拽跳转，`← / →` 每次 ±1 秒；可设「播完 N 遍后停止」「播放 N 分钟后停止」
- **练习模式** — 乐谱分页 + 十五键高亮（琴键标音名与简谱），和弦成组判定，错键直接标在琴键上，示范可停，练完出错误统计
- **录制成谱** — 照着弹一遍就生成曲谱：只管按琴键，第一个音自动起表，弹完直接进编辑器微调
- **曲谱编辑器** — 钢琴卷帘写入、框选复制粘贴、拖拽定位、撤销、正交网格吸附；导出曲谱 JSON / MIDI / 分享码，导入 MIDI 与分享码
- **音频 / 视频转曲谱** — 选一段音频或视频，识别旋律与节奏生成光遇 15 键曲谱，再进编辑器微调
- **曲谱分享码** — 把曲谱压成 `SKY1:` 开头的纯文本，聊天窗口直接发给好友导入
- **纯播放器模式** — 不切光遇、不注入按键，用程序内音色播放；可当挂机音乐盒
- **界面发声** — 六种音色，可让程序跟着演奏同步出声
- **外观** — 自定义背景图、毛玻璃模糊与遮罩可调
- **悬浮条** — 演奏时缩成小条贴右下角并可拖动记位置，显示曲名、进度与剩余时间；支持透明度与鼠标穿透（悬停「解除穿透」恢复操作），游戏里也能暂停、切歌
- **自动更新检查** — 启动时比对仓库里的 `update.json`，有新版本点一下就把源码拉下来覆盖，重启即生效
- **公告** — 启动动画结束后拉取仓库里的 `notice.json`，有新公告就弹一次；可点「不再提醒」跳过同一条

## 下载

| 版本 | 说明 | Gitee | GitHub |
| --- | --- | --- | --- |
| v1.17.0 安装版 | 96 MB，装到 `Program Files`，带卸载 | [下载][g-setup] | [下载][h-setup] |
| v1.17.0 免安装 | 87 MB，解压即用 | [下载][g-port] | [下载][h-port] |

[g-setup]: https://gitee.com/Tloml-Starry/SkyPiano/releases/download/v1.17.0/SkyPiano-Setup-1.17.0.exe
[h-setup]: https://github.com/TciFurh/SkyPiano/releases/download/v1.17.0/SkyPiano-Setup-1.17.0.exe
[g-port]: https://gitee.com/Tloml-Starry/SkyPiano/releases/download/v1.17.0/SkyPiano-v1.17.0-win32-x64.7z
[h-port]: https://github.com/TciFurh/SkyPiano/releases/download/v1.17.0/SkyPiano-v1.17.0-win32-x64.7z

免安装版需要 7-Zip 或 Bandizip 解压。历史版本在 [Gitee Releases](https://gitee.com/Tloml-Starry/SkyPiano/releases) / [GitHub Releases](https://github.com/TciFurh/SkyPiano/releases)。

## 第一次用

1. 安装版双击安装，免安装版解压到任意目录（路径别含特殊字符）
2. 打开 `Sky Piano.exe`，**UAC 弹窗必须点「是」**
3. 首次启动会自动读默认曲库目录 `D:\Downloads\SkyAutoMusic\score\score`，换了位置就点左下角「曲库目录」重选
4. 打开光遇，选一首曲子点播放

管理员权限不是可选项：游戏以管理员身份运行时，普通权限进程发出的 `SendInput` 会被 UIPI 静默丢弃——返回值还是成功，但游戏一个音都收不到。设置面板里能看到当前是否有管理员权限。

## 用法

1. 左侧选曲，主区显示信息与 15 键琴盘
2. 点「播放」→ 倒计时 → 自动切到光遇并开始弹
3. 中途暂停按 `Alt+F9`，停止按 `Alt+F10`，都不用切回程序
4. 底部状态行实时显示有没有连上光遇、权限够不够

琴键可以点，点一下会真的往系统发一次按键，用来试听和验证键位。

## 快捷键

| 操作 | 窗口内 | 全局（游戏里也生效） |
| --- | --- | --- |
| 播放 / 暂停 | `空格` | `Alt+F9` |
| 停止 | `Esc` | `Alt+F10` |
| 上一首 | — | `Ctrl+Alt+←` |
| 下一首 | — | `Ctrl+Alt+→` |

全局热键在设置页可点击重录，必须带 Ctrl / Alt / Shift 之一。

编辑器另有：`Ctrl+S` 保存、`Ctrl+Z` 撤销、`Ctrl+C/X/V` 复制剪切粘贴、`Ctrl+A` 全选、`Delete` 删除选区、按住 `空格` 拖动平移、滚轮缩放。

## 曲谱格式

兼容 SkyStudio 导出的 JSON：

```json
[{
  "name": "曲名",
  "author": "作者",
  "bpm": 240,
  "pitchLevel": 0,
  "isEncrypted": false,
  "songNotes": [
    { "time": 0,   "key": "1Key0" },
    { "time": 500, "key": "1Key7" }
  ]
}]
```

解析规则（按本地 1588 份曲谱实测）：

| 字段 | 说明 |
| --- | --- |
| `time` | 毫秒，从 0 开始 |
| `key` | `{乐器}Key{音阶}`，音阶 0–14 共 15 个；也兼容无前缀的 `Key7` |
| `instruments` | 一份谱可能含 1–3 个声部，一个人只能拿一个乐器，界面里可切声部或选「全部」合并 |
| `pitchLevel` | 调式标记，0=C … 11=B，只作元信息显示，不改变按键 |
| `isEncrypted` | `true` 的谱无法解析（音符被加密成数字），会明确提示 |

1588 份里 1578 份可解析，10 份是加密谱。

## 键位

光遇 PC 版默认布局，3 行 × 5 列，15 个音跨 2 个八度：

```
Y  U  I  O  P     音阶 1–5
H  J  K  L  ;     音阶 6–10
N  M  ,  .  /     音阶 11–15
```

游戏里改过键位就在设置面板逐格重绑：点格子，按想绑的键，立刻生效；支持一键恢复默认。

## 精度是怎么做的

`SendInput` 走**扫描码**（`KEYEVENTF_SCANCODE`）而不是虚拟键码，游戏输入层识别率更高，也不受输入法影响。

时序上做了三件事：

1. 启动时 `timeBeginPeriod(1)`，把 Windows 默认 15.6ms 的定时器粒度压到 1ms
2. 演奏跑在独立的 `worker_thread` 里，按键注入直接在该线程完成，不经过 IPC
3. 每个音符用 `hrtime` 绝对时刻对齐，最后 2ms 自旋补足，实测 P95 误差 < 1ms

同一时刻的多个音符（和弦）合并成一次 `SendInput`，不会拆成多次造成散音。

## 更新机制

每次启动会先读仓库根目录的 `update.json`，拉不到再退回去请求两个平台的 `releases/latest`，取版本号较大的一个与本地比对。

- 有新版本 → 右上角弹一条提示，显示版本号与更新摘要
- 点「立即更新」→ 按清单把 `src/` 与 `package.json` 逐文件拉下来覆盖本地，进度实时显示，完成后自动重启
- 点「忽略此版本」→ 记住版本号，之后不再为它弹窗
- 点「发布页」→ 浏览器打开发布页，想手动下安装包时用

覆盖前所有文件会先下到临时目录并逐个校验大小与 sha1，全部就绪才动本地文件；写入时先备份，中途任何一步失败都会自动回滚，不会留下半新半旧的状态。

改一行代码提交到仓库根目录的 `update.json` 对应的分支，下次启动用户就能收到，不必重新发包。发版时跑一次 `node scripts/make-manifest.js` 更新清单即可。

设置页「更新」分组可以关掉启动检查，也可以随时手动检查。

## 已知限制

- **游戏以外的东西也会收到按键**。注入是系统级的，发给当前前台窗口。倒计时期间务必切到游戏。
- 光遇必须以窗口化或无边框窗口运行，独占全屏下置顶可能失效。
- **加密曲谱不支持**，这是格式本身的设计。
- 多声部谱单人只能弹其中一个声部；选「全部」合并时音域可能超出 15 键而被丢掉。
- 游戏里开着输入法时，切到游戏后建议按一下 `Shift` 或切到英文。

## 目录结构

```
SkyPiano/
├─ src/
│  ├─ main/
│  │  ├─ main.js           Electron 主进程、IPC、热键、窗口、提权
│  │  ├─ parser.js         曲谱解析、加密检测、曲库扫描
│  │  ├─ input.js          SendInput 封装（手工构造 INPUT 结构）
│  │  ├─ scancode.js       扫描码表与默认键位
│  │  ├─ updater.js        版本检查与源码覆盖更新
│  │  ├─ win32.js          窗口查找、前台切换、提权启动
│  │  └─ player-worker.js  高精度调度引擎
│  ├─ preload/preload.js   contextBridge 白名单
│  └─ renderer/            界面（HTML + CSS + 原生 JS）
│     ├─ app.js            主界面、曲库、演奏、热键、更新提示
│     ├─ practice.js       练习模式
│     ├─ recorder.js       录制成谱
│     ├─ editor.js         曲谱编辑器
│     └─ synth.js          Web Audio 合成器
├─ installer/setup.nsi     NSIS 安装脚本
├─ test/                   探测器与精度实测脚本
├─ assets/                 图标
└─ 启动.bat                源码方式启动
```

## 排错

**点了播放但游戏没反应**

1. 设置里看「管理员权限」是否为「否」，而游戏是管理员启动的 → 用管理员身份重开
2. 确认播放时前台窗口确实是游戏
3. 点一个琴键试试，如果连记事本都收不到，是注入被拦了

**节奏听起来抖**

把「按键时长」调大一点（默认 40ms，个别音还漏可试 55–70ms），或在游戏里把帧率提到 60fps 以上。

**某个键不响**

游戏里同时按多个键可能有冲突（键盘鬼键），或该键被游戏占用。在设置里换个键位。

**启动时提示检查更新失败**

正常现象，只说明当前网络连不上两个平台之一，不影响使用。程序会继续用本地版本，也可在设置里手动重试。

运行日志在 `%APPDATA%\skypiano\player.log`。

## 自检

```bash
node test/probe.js     # 解析 + 注入链路 + 精度抽样
node test/timing.js    # 调度精度对比（含 timeBeginPeriod 前后）
```

## 开发

```bash
npm install                       # 装依赖
npm start                         # 源码运行
npx electron-packager . SkyPiano --platform=win32 --arch=x64 \
  --out=dist --overwrite --electron-version=45.7.0 --app-version=1.10.0 \
  --prune=true --icon=assets/icon.ico
```

打安装包：把 `dist/SkyPiano-win32-x64` 的路径传给 `installer/setup.nsi`，用 NSIS 3.13 编译：

```bash
makensis "/DSRC=<dist 绝对路径>" "/DOUTDIR=<输出目录>" setup.nsi
```

脚本文件必须存成 **UTF-8 with BOM**，否则 NSIS 会按 ACP 解析中文并报 `Bad text encoding`。

## 协议

[MIT](LICENSE)

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。
