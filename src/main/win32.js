'use strict';
/**
 * 窗口查找与前台控制
 * SendInput 只会送到「前台窗口」，所以演奏前必须把光遇切到前台并确认成功
 */
const koffi = require('koffi');

let loaded = false;
let A = null;

const GW_HWNDNEXT = 2;
const SW_RESTORE = 9;
const SW_SHOW = 5;
const HWND_TOPMOST = -1n;
const HWND_NOTOPMOST = -2n;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_SHOWWINDOW = 0x0040;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

// 光遇：游戏本体 Steam 版进程 Sky.exe；登录器是 skylogin-vX.exe，必须排除
const EXE_EXACT = /^sky\.exe$/i;
const EXE_FUZZY = /^sky[a-z0-9._-]*\.exe$/i;
const EXE_BLOCK = /(login|launcher|updater|installer|helper|crash|report|skypiano|skyauto|skyplayer)/i;
const TITLE_RE = /(sky\s*[:：-]?\s*children|children of the light|光遇|Sky\s*[-—:]\s*)/i;
const SELF_RE = /skypiano/i;

function load() {
  if (loaded) return;
  const u = koffi.load('user32.dll');
  const k = koffi.load('kernel32.dll');

  A = {
    GetTopWindow: u.func('uint64 __stdcall GetTopWindow(uint64 hWnd)'),
    GetWindow: u.func('uint64 __stdcall GetWindow(uint64 hWnd, uint32 uCmd)'),
    IsWindowVisible: u.func('bool __stdcall IsWindowVisible(uint64 hWnd)'),
    IsIconic: u.func('bool __stdcall IsIconic(uint64 hWnd)'),
    GetWindowTextW: u.func('int __stdcall GetWindowTextW(uint64 hWnd, void *buf, int nMax)'),
    GetWindowTextLengthW: u.func('int __stdcall GetWindowTextLengthW(uint64 hWnd)'),
    GetWindowThreadProcessId: u.func('uint32 __stdcall GetWindowThreadProcessId(uint64 hWnd, void *pidBuf)'),
    GetForegroundWindow: u.func('uint64 __stdcall GetForegroundWindow()'),
    ShowWindow: u.func('bool __stdcall ShowWindow(uint64 hWnd, int nCmdShow)'),
    SetForegroundWindow: u.func('bool __stdcall SetForegroundWindow(uint64 hWnd)'),
    BringWindowToTop: u.func('bool __stdcall BringWindowToTop(uint64 hWnd)'),
    SetWindowPos: u.func('bool __stdcall SetWindowPos(uint64 hWnd, int64 after, int x, int y, int cx, int cy, uint32 flags)'),
    AttachThreadInput: u.func('bool __stdcall AttachThreadInput(uint32 idAttach, uint32 idAttachTo, bool fAttach)'),
    OpenProcess: k.func('uint64 __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)'),
    CloseHandle: k.func('bool __stdcall CloseHandle(uint64 h)'),
    QueryFullProcessImageNameW: k.func('bool __stdcall QueryFullProcessImageNameW(uint64 h, uint32 flags, void *buf, void *sizeBuf)'),
    GetCurrentThreadId: k.func('uint32 __stdcall GetCurrentThreadId()'),
    GetCurrentProcessId: k.func('uint32 __stdcall GetCurrentProcessId()'),
  };
  loaded = true;
}

function windowText(hwnd) {
  const len = A.GetWindowTextLengthW(hwnd);
  if (len <= 0) return '';
  const buf = Buffer.alloc((len + 2) * 2);
  const n = A.GetWindowTextW(hwnd, buf, len + 1);
  if (n <= 0) return '';
  return buf.toString('utf16le', 0, n * 2);
}

function pidOf(hwnd) {
  const b = Buffer.alloc(4);
  A.GetWindowThreadProcessId(hwnd, b);
  return b.readUInt32LE(0);
}

function exeNameOf(pid) {
  const h = A.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (!h) return '';
  try {
    const buf = Buffer.alloc(2048);
    const sizeBuf = Buffer.alloc(4);
    sizeBuf.writeUInt32LE(1024, 0);
    const ok = A.QueryFullProcessImageNameW(h, 0, buf, sizeBuf);
    if (!ok) return '';
    const len = sizeBuf.readUInt32LE(0);
    const full = buf.toString('utf16le', 0, len * 2);
    const i = Math.max(full.lastIndexOf('\\'), full.lastIndexOf('/'));
    return (i >= 0 ? full.slice(i + 1) : full).toLowerCase();
  } finally {
    A.CloseHandle(h);
  }
}

/** 枚举所有顶层窗口，返回候选列表（供诊断） */
function listWindows() {
  load();
  const out = [];
  let hwnd = A.GetTopWindow(0);
  let guard = 0;
  while (hwnd && guard++ < 3000) {
    if (A.IsWindowVisible(hwnd)) {
      const title = windowText(hwnd);
      if (title) {
        const pid = pidOf(hwnd);
        out.push({ hwnd, title, exe: exeNameOf(pid), pid });
      }
    }
    hwnd = A.GetWindow(hwnd, GW_HWNDNEXT);
  }
  return out;
}

/**
 * 查找光遇窗口
 * 先按进程名精确匹配，再按 exe 模糊 + 标题匹配兜底（国服/不同发行版进程名不同）
 */
function findGameWindow() {
  load();
  const wins = listWindows();
  const selfExe = exeNameOf(A.GetCurrentProcessId());

  const candidates = wins.filter((w) => {
    if (!w.exe) return false;
    if (EXE_BLOCK.test(w.exe) || SELF_RE.test(w.exe)) return false;
    if (w.exe === selfExe) return false;
    if (EXE_EXACT.test(w.exe)) return true;
    return EXE_FUZZY.test(w.exe) && TITLE_RE.test(w.title);
  });
  if (candidates.length) {
    const byTitle = candidates.find((w) => TITLE_RE.test(w.title));
    return byTitle || candidates[0];
  }
  // 兜底：只靠标题（进程名被改过的第三方客户端）
  return wins.find((w) => TITLE_RE.test(w.title) && !SELF_RE.test(w.exe) && !EXE_BLOCK.test(w.exe)) || null;
}

/** 把窗口切到前台并验证；返回是否成功 */
function focusWindow(hwnd) {
  load();
  if (!hwnd) return false;

  if (A.IsIconic(hwnd)) A.ShowWindow(hwnd, SW_RESTORE);
  A.ShowWindow(hwnd, SW_SHOW);

  if (A.GetForegroundWindow() !== hwnd) {
    // 前台锁（SetForegroundWindow 对非前台进程有限制）：临时挂到当前前台线程
    const fg = A.GetForegroundWindow();
    if (fg) {
      const pidBuf = Buffer.alloc(4);
      const fgThread = A.GetWindowThreadProcessId(fg, pidBuf);
      const curThread = A.GetCurrentThreadId();
      let attached = false;
      try {
        attached = A.AttachThreadInput(curThread, fgThread, true);
      } catch {}
      A.SetForegroundWindow(hwnd);
      try {
        A.BringWindowToTop(hwnd);
      } catch {}
      if (attached) A.AttachThreadInput(curThread, fgThread, false);
    } else {
      A.SetForegroundWindow(hwnd);
    }
  }

  // 兜底：短暂置顶会强制窗口升到最前并获得焦点，随后立刻取消置顶
  if (A.GetForegroundWindow() !== hwnd) {
    const flags = SWP_NOSIZE | SWP_NOMOVE | SWP_SHOWWINDOW;
    A.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
    A.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
  }

  return A.GetForegroundWindow() === hwnd;
}

/** 当前前台窗口信息（诊断用） */
function foregroundInfo() {
  load();
  const hwnd = A.GetForegroundWindow();
  if (!hwnd) return { hwnd: 0n, title: '', exe: '' };
  return { hwnd, title: windowText(hwnd), exe: exeNameOf(pidOf(hwnd)) };
}

/** 轻量：只取前台句柄（演奏中每批调用，开销必须小） */
function getForegroundHwnd() {
  load();
  return A.GetForegroundWindow();
}

let _shell32 = null;
/** 以管理员身份重新启动指定程序；返回是否成功拉起 */
function shellExecuteRunas(file, params, cwd) {
  if (!_shell32) _shell32 = koffi.load('shell32.dll');
  const ShellExecuteW = _shell32.func(
    'uint64 __stdcall ShellExecuteW(uint64 hwnd, str16 op, str16 file, str16 params, str16 dir, int show)'
  );
  const rc = ShellExecuteW(0, 'runas', file, params, cwd, 1);
  return Number(rc) > 32;
}

module.exports = { load, findGameWindow, focusWindow, foregroundInfo, getForegroundHwnd, shellExecuteRunas, listWindows };
