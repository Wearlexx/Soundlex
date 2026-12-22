from __future__ import annotations

import collections
import ctypes
import sys
import threading
import time
from typing import Any

# Widget layout constants — must stay in sync with src/main/widget.ts and FloatingWidget.tsx
WIDGET_WIDTH_DIP = 360
WIDGET_HEIGHT_DIP = 496
PILL_WIDTH_DIP = 248
PILL_HEIGHT_DIP = 40
PILL_BOTTOM_PAD_DIP = 4
START_GAP_DIP = 10
PILL_TOP_IN_WIN_DIP = WIDGET_HEIGHT_DIP - PILL_BOTTOM_PAD_DIP - PILL_HEIGHT_DIP  # 452
PILL_RIGHT_IN_WIN_DIP = (WIDGET_WIDTH_DIP + PILL_WIDTH_DIP) // 2  # 304
FALLBACK_RIGHT_MARGIN_DIP = 180

_WS_CAPTION = 0x00C00000
_WS_THICKFRAME = 0x00040000

_EVENT_OBJECT_LOCATIONCHANGE = 0x800B
_WINEVENT_SKIPOWNPROCESS = 0x0002
_OBJID_WINDOW = 0
_WM_QUIT = 0x0012
_GW_HWNDPREV = 3

_SWP_NOSIZE = 0x0001
_SWP_NOMOVE = 0x0002
_SWP_NOZORDER = 0x0004
_SWP_NOACTIVATE = 0x0010
_SWP_ASYNCWINDOWPOS = 0x4000

_JUMP_DELTA_PX = 24
_SMOOTH_SLIDE_MS = 170
_SMOOTH_STEP_SEC = 0.008
_ZORDER_INTERVAL_SEC = 0.5

_IGNORED_FULLSCREEN_CLASSES = frozenset(
    {
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "Progman",
        "WorkerW",
        "NotifyIconOverflowWindow",
        "Windows.UI.Core.CoreWindow",
    }
)

_dpi_initialized = False
_uia_lock = threading.Lock()
_uia_tls = threading.local()
_start_cache_lock = threading.Lock()
_cached_tray_hwnd: int = 0
_cached_start_elem: int = 0
_last_start_query_at: float = 0.0
_last_start_left_px: int | None = None
_last_tray_notify_left_px: int | None = None
_START_QUERY_INTERVAL_SEC = 0.15

_expanded_hwnds_lock = threading.Lock()
_expanded_hwnds: set[int] = set()

_last_transform_lock = threading.Lock()
_last_transform: dict[int, tuple[int, int]] = {}
_last_zorder_at: dict[int, float] = {}

_trace_lock = threading.Lock()
_trace_deque: collections.deque[dict[str, Any]] = collections.deque(maxlen=60)

_interp_lock = threading.Lock()
_interp_gen: int = 0
_interp_active_hwnd: int = 0
_interp_hide_until: float = 0.0

_wakeup_event = threading.Event()

_cached_geom_lock = threading.Lock()
_cached_geom: dict[str, Any] = {}

_hook_lock = threading.Lock()
_active_widget_hwnd: int = 0
_hook_tray_hwnd: int = 0
_hook_thread: threading.Thread | None = None
_hook_thread_id: int = 0
_hook_callback_ref: Any = None
_last_hook_top_px: int | None = None
_last_hook_tick_at: float = 0.0


def _record_trace(
    src: str,
    top_px: int,
    visible_px: int,
    delta_px: int,
    target_y: int | None,
    ok: bool | None,
) -> None:
    entry = {
        "t": round(time.monotonic(), 4),
        "src": src,
        "top_px": int(top_px),
        "visible_px": int(visible_px),
        "delta_px": int(delta_px),
        "target_y": int(target_y) if target_y is not None else None,
        "ok": ok,
    }
    with _trace_lock:
        _trace_deque.append(entry)


def get_taskbar_trace() -> list[dict[str, Any]]:
    with _trace_lock:
        return list(_trace_deque)


def wait_for_taskbar_change(timeout_sec: float) -> bool:
    triggered = _wakeup_event.wait(max(0.0, timeout_sec))
    if triggered:
        _wakeup_event.clear()
    return triggered


def is_interpolating(widget_hwnd: int | None = None) -> bool:
    with _interp_lock:
        if _interp_active_hwnd == 0:
            return False
        if widget_hwnd is None:
            return True
        return _interp_active_hwnd == int(widget_hwnd)


def _cancel_interpolation() -> None:
    global _interp_gen, _interp_active_hwnd, _interp_hide_until
    with _interp_lock:
        _interp_gen += 1
        _interp_active_hwnd = 0
        _interp_hide_until = 0.0


def _start_smooth_slide(
    widget_hwnd: int,
    x_px: int,
    from_y_px: int,
    to_y_px: int,
    duration_ms: int = _SMOOTH_SLIDE_MS,
    is_hiding: bool = False,
) -> None:
    global _interp_gen, _interp_active_hwnd, _interp_hide_until

    hwnd_key = int(widget_hwnd)
    if hwnd_key == 0 or from_y_px == to_y_px:
        if hwnd_key:
            _move_widget_px(hwnd_key, x_px, to_y_px)
        return

    duration_sec = max(0.016, duration_ms / 1000.0)
    with _interp_lock:
        _interp_gen += 1
        my_gen = _interp_gen
        _interp_active_hwnd = hwnd_key
        _interp_hide_until = (time.monotonic() + duration_sec + 0.015) if is_hiding else 0.0

    def _run_slide() -> None:
        global _interp_active_hwnd, _interp_hide_until
        start_t = time.monotonic()
        try:
            while True:
                with _interp_lock:
                    if my_gen != _interp_gen:
                        return
                with _expanded_hwnds_lock:
                    if hwnd_key in _expanded_hwnds:
                        return

                elapsed = time.monotonic() - start_t
                t = min(1.0, elapsed / duration_sec)
                eased = 1.0 - (1.0 - t) ** 3
                cur_y = round(from_y_px + (to_y_px - from_y_px) * eased)
                _move_widget_px(hwnd_key, x_px, cur_y)

                if t >= 1.0:
                    break
                time.sleep(_SMOOTH_STEP_SEC)
        finally:
            with _interp_lock:
                if my_gen == _interp_gen:
                    _interp_active_hwnd = 0
                    _interp_hide_until = 0.0
                    _wakeup_event.set()

    threading.Thread(target=_run_slide, name="sw-taskbar-slide", daemon=True).start()


def _is_fullscreen_style(is_zoomed: bool, style: int) -> bool:
    """
    Distinguishes true borderless fullscreen windows from normal maximized windows.
    When Windows auto-hide taskbar is enabled, rcWork == rcMonitor so maximized windows
    cover the full monitor rect and must NOT be treated as fullscreen.
    """
    if is_zoomed:
        return False
    if (style & _WS_CAPTION) == _WS_CAPTION and (style & _WS_THICKFRAME) != 0:
        return False
    return True


def _is_windows_10() -> bool:
    if sys.platform != "win32":
        return False
    try:
        ver = sys.getwindowsversion()
        return ver.major < 10 or (ver.major == 10 and ver.build < 22000)
    except Exception:
        return False


def compute_pill_height_dip(tray_height_dip: int, is_win10: bool) -> int:
    if tray_height_dip <= 0:
        return 32 if is_win10 else PILL_HEIGHT_DIP
    if is_win10:
        return max(26, min(36, int(tray_height_dip) - 8))
    return max(28, min(PILL_HEIGHT_DIP, int(tray_height_dip) - 8))


def compute_widget_rect_px(
    tray_top_px: int,
    tray_height_px: int,
    mon_left_px: int,
    mon_right_px: int,
    mon_bottom_px: int,
    start_left_px: int | None,
    scale: float,
    expanded: bool = False,
    tray_notify_left_px: int | None = None,
    pill_height_dip: int | None = None,
    is_win10: bool = False,
) -> tuple[int, int]:
    """
    Computes physical-pixel top-left (x, y) for the transparent widget window so the
    pill sits START_GAP_DIP left of the Windows 11 centered Start button, OR on Windows 10
    (and left-aligned Windows 11 taskbars) left of TrayNotifyWnd / News & Interests.
    """
    eff_scale = scale if scale and scale > 0 else 1.0
    win_w_px = round(WIDGET_WIDTH_DIP * eff_scale)
    eff_pill_h_dip = (
        int(pill_height_dip)
        if pill_height_dip is not None and pill_height_dip > 0
        else compute_pill_height_dip(round(tray_height_px / eff_scale), is_win10)
    )
    pill_h_px = round(eff_pill_h_dip * eff_scale)
    pill_top_in_win_px = round((WIDGET_HEIGHT_DIP - PILL_BOTTOM_PAD_DIP - eff_pill_h_dip) * eff_scale)
    pill_right_in_win_px = round(PILL_RIGHT_IN_WIN_DIP * eff_scale)
    gap_px = round(START_GAP_DIP * eff_scale)

    min_anchor_x = mon_left_px + round((PILL_WIDTH_DIP + START_GAP_DIP + 8) * eff_scale)
    if not is_win10 and start_left_px is not None and start_left_px >= min_anchor_x:
        raw_left = start_left_px - gap_px - pill_right_in_win_px
    elif tray_notify_left_px is not None and tray_notify_left_px >= min_anchor_x:
        raw_left = tray_notify_left_px - gap_px - pill_right_in_win_px
    else:
        raw_left = mon_right_px - win_w_px - round(FALLBACK_RIGHT_MARGIN_DIP * eff_scale)

    win_left_px = max(mon_left_px, min(mon_right_px - win_w_px, raw_left))

    effective_tray_top = (mon_bottom_px - tray_height_px) if expanded else tray_top_px
    pill_top_px = effective_tray_top + round((tray_height_px - pill_h_px) / 2)
    win_top_px = pill_top_px - pill_top_in_win_px
    return (int(win_left_px), int(win_top_px))


def _ensure_dpi_aware() -> None:
    global _dpi_initialized
    if _dpi_initialized or sys.platform != "win32":
        return
    _dpi_initialized = True
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        pass


def _move_widget_px(widget_hwnd: int, win_left_px: int, win_top_px: int) -> bool:
    """
    Moves the widget window in physical pixels WITHOUT touching Z-order.
    Combining move + insert_after higher Z-band Shell windows in a single SetWindowPos call
    causes Win32 to reject the entire operation, freezing the pill during taskbar slides.
    """
    if sys.platform != "win32" or not widget_hwnd:
        return False

    import ctypes.wintypes as wt

    try:
        u32 = ctypes.windll.user32
        u32.IsWindow.argtypes = [wt.HWND]
        u32.IsWindow.restype = wt.BOOL
        u32.SetWindowPos.argtypes = [
            wt.HWND,
            wt.HWND,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            wt.UINT,
        ]
        u32.SetWindowPos.restype = wt.BOOL

        hwnd_key = int(widget_hwnd)
        if not u32.IsWindow(hwnd_key):
            with _last_transform_lock:
                _last_transform.pop(hwnd_key, None)
                _last_zorder_at.pop(hwnd_key, None)
            with _expanded_hwnds_lock:
                _expanded_hwnds.discard(hwnd_key)
            return False

        ok = bool(
            u32.SetWindowPos(
                hwnd_key,
                0,
                int(win_left_px),
                int(win_top_px),
                0,
                0,
                _SWP_NOSIZE | _SWP_NOZORDER | _SWP_NOACTIVATE | _SWP_ASYNCWINDOWPOS,
            )
        )
        if ok:
            with _last_transform_lock:
                _last_transform[hwnd_key] = (int(win_left_px), int(win_top_px))
        return ok
    except Exception:
        return False


def _sync_zorder_only(widget_hwnd: int, tray_hwnd: int) -> bool:
    """
    Updates Z-order ONLY (SWP_NOMOVE | SWP_NOSIZE), walking up to 6 GW_HWNDPREV siblings
    above Shell_TrayWnd so higher Z-band Shell/UIAccess windows never block placement.
    """
    if sys.platform != "win32" or not widget_hwnd or not tray_hwnd:
        return False

    import ctypes.wintypes as wt

    try:
        u32 = ctypes.windll.user32
        u32.GetWindow.argtypes = [wt.HWND, wt.UINT]
        u32.GetWindow.restype = wt.HWND
        u32.SetWindowPos.argtypes = [
            wt.HWND,
            wt.HWND,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            wt.UINT,
        ]
        u32.SetWindowPos.restype = wt.BOOL

        hwnd_key = int(widget_hwnd)
        prev_hwnd = u32.GetWindow(int(tray_hwnd), _GW_HWNDPREV)
        if prev_hwnd == hwnd_key:
            return True

        flags = _SWP_NOSIZE | _SWP_NOMOVE | _SWP_NOACTIVATE | _SWP_ASYNCWINDOWPOS
        if not prev_hwnd:
            return bool(u32.SetWindowPos(hwnd_key, ctypes.c_void_p(-1), 0, 0, 0, 0, flags))

        candidate = prev_hwnd
        for _ in range(6):
            if not candidate:
                break
            if candidate == hwnd_key:
                return True
            if u32.SetWindowPos(hwnd_key, candidate, 0, 0, 0, 0, flags):
                return True
            candidate = u32.GetWindow(candidate, _GW_HWNDPREV)

        return bool(u32.SetWindowPos(hwnd_key, ctypes.c_void_p(-1), 0, 0, 0, 0, flags))
    except Exception:
        return False


def _stop_hook_thread_locked() -> None:
    global _hook_tray_hwnd, _hook_thread, _hook_thread_id
    tid = _hook_thread_id
    _hook_tray_hwnd = 0
    _hook_thread = None
    _hook_thread_id = 0
    if sys.platform == "win32" and tid:
        try:
            import ctypes.wintypes as wt

            u32 = ctypes.windll.user32
            u32.PostThreadMessageW.argtypes = [wt.DWORD, wt.UINT, wt.WPARAM, wt.LPARAM]
            u32.PostThreadMessageW.restype = wt.BOOL
            u32.PostThreadMessageW(tid, _WM_QUIT, 0, 0)
        except Exception:
            pass


def _start_win_event_hook_for_tray(tray_hwnd: int) -> None:
    global _hook_tray_hwnd, _hook_thread, _hook_thread_id, _hook_callback_ref, _last_hook_top_px

    if sys.platform != "win32" or not tray_hwnd:
        return

    tray_key = int(tray_hwnd)
    with _hook_lock:
        if (
            _hook_tray_hwnd == tray_key
            and _hook_thread is not None
            and _hook_thread.is_alive()
        ):
            return
        _stop_hook_thread_locked()
        _hook_tray_hwnd = tray_key
        _last_hook_top_px = None

    def _run_hook_loop() -> None:
        global _hook_thread_id, _hook_callback_ref, _last_hook_top_px, _hook_tray_hwnd

        import ctypes.wintypes as wt

        _ensure_dpi_aware()
        u32 = ctypes.windll.user32
        k32 = ctypes.windll.kernel32
        k32.GetCurrentThreadId.argtypes = []
        k32.GetCurrentThreadId.restype = wt.DWORD

        my_tid = int(k32.GetCurrentThreadId())
        with _hook_lock:
            if _hook_tray_hwnd != tray_key:
                return
            _hook_thread_id = my_tid

        u32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
        u32.GetWindowThreadProcessId.restype = wt.DWORD
        u32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
        u32.GetWindowRect.restype = wt.BOOL
        u32.GetMessageW.argtypes = [ctypes.POINTER(wt.MSG), wt.HWND, wt.UINT, wt.UINT]
        u32.GetMessageW.restype = ctypes.c_int
        u32.TranslateMessage.argtypes = [ctypes.POINTER(wt.MSG)]
        u32.DispatchMessageW.argtypes = [ctypes.POINTER(wt.MSG)]
        u32.UnhookWinEvent.argtypes = [wt.HANDLE]
        u32.UnhookWinEvent.restype = wt.BOOL

        tray_pid = wt.DWORD(0)
        tray_tid = int(u32.GetWindowThreadProcessId(tray_key, ctypes.byref(tray_pid)) or 0)
        if not tray_pid.value or not tray_tid:
            return

        WinEventProc = ctypes.WINFUNCTYPE(
            None,
            wt.HANDLE,
            wt.DWORD,
            wt.HWND,
            wt.LONG,
            wt.LONG,
            wt.DWORD,
            wt.DWORD,
        )

        def _on_event(
            _hook: Any,
            _event: int,
            hwnd: int,
            id_object: int,
            _id_child: int,
            _event_thread: int,
            _event_time: int,
        ) -> None:
            global _last_hook_top_px
            if not hwnd or int(hwnd) != tray_key or int(id_object) != _OBJID_WINDOW:
                return

            rc = wt.RECT()
            if not u32.GetWindowRect(tray_key, ctypes.byref(rc)):
                return

            cur_top = int(rc.top)
            delta = 0 if _last_hook_top_px is None else (cur_top - _last_hook_top_px)
            if _last_hook_top_px is not None and delta == 0:
                return

            prev_top = _last_hook_top_px
            _last_hook_top_px = cur_top
            _wakeup_event.set()

            with _hook_lock:
                w_hwnd = _active_widget_hwnd
            with _cached_geom_lock:
                geom = dict(_cached_geom)
            with _start_cache_lock:
                start_left = _last_start_left_px
                tray_notify_left = _last_tray_notify_left_px

            if not w_hwnd or not geom:
                return
            with _expanded_hwnds_lock:
                if w_hwnd in _expanded_hwnds:
                    return

            win_left_px, win_top_px = compute_widget_rect_px(
                tray_top_px=cur_top,
                tray_height_px=geom["height_px"],
                mon_left_px=geom["mon_left_px"],
                mon_right_px=geom["mon_right_px"],
                mon_bottom_px=geom["mon_bottom_px"],
                start_left_px=start_left,
                scale=geom["scale"],
                expanded=False,
                tray_notify_left_px=tray_notify_left,
                pill_height_dip=geom.get("pill_height_dip"),
                is_win10=bool(geom.get("is_win10", False)),
            )
            visible_px = max(0, min(int(rc.bottom), geom["mon_bottom_px"]) - max(cur_top, 0))

            if abs(delta) < _JUMP_DELTA_PX:
                global _last_hook_tick_at
                _cancel_interpolation()
                with _hook_lock:
                    _last_hook_tick_at = time.monotonic()
                ok = _move_widget_px(w_hwnd, win_left_px, win_top_px)
                _record_trace("hook_tick", cur_top, visible_px, delta, win_top_px, ok)
            else:
                with _last_transform_lock:
                    prev_pos = _last_transform.get(w_hwnd)
                if prev_pos is not None:
                    from_y_px = prev_pos[1]
                else:
                    fallback_top = prev_top if prev_top is not None else (cur_top - delta)
                    _, from_y_px = compute_widget_rect_px(
                        tray_top_px=fallback_top,
                        tray_height_px=geom["height_px"],
                        mon_left_px=geom["mon_left_px"],
                        mon_right_px=geom["mon_right_px"],
                        mon_bottom_px=geom["mon_bottom_px"],
                        start_left_px=start_left,
                        scale=geom["scale"],
                        expanded=False,
                        tray_notify_left_px=tray_notify_left,
                        pill_height_dip=geom.get("pill_height_dip"),
                        is_win10=bool(geom.get("is_win10", False)),
                    )
                _start_smooth_slide(
                    w_hwnd,
                    win_left_px,
                    from_y_px,
                    win_top_px,
                    duration_ms=_SMOOTH_SLIDE_MS,
                    is_hiding=(delta > 0),
                )
                _record_trace("hook_jump", cur_top, visible_px, delta, win_top_px, True)

        cb = WinEventProc(_on_event)
        _hook_callback_ref = cb
        u32.SetWinEventHook.argtypes = [
            wt.DWORD,
            wt.DWORD,
            wt.HMODULE,
            WinEventProc,
            wt.DWORD,
            wt.DWORD,
            wt.DWORD,
        ]
        u32.SetWinEventHook.restype = wt.HANDLE

        hook = u32.SetWinEventHook(
            _EVENT_OBJECT_LOCATIONCHANGE,
            _EVENT_OBJECT_LOCATIONCHANGE,
            0,
            cb,
            tray_pid.value,
            tray_tid,
            _WINEVENT_SKIPOWNPROCESS,
        )
        if not hook:
            with _hook_lock:
                if _hook_tray_hwnd == tray_key:
                    _hook_tray_hwnd = 0
            return

        msg = wt.MSG()
        try:
            while u32.GetMessageW(ctypes.byref(msg), 0, 0, 0) > 0:
                u32.TranslateMessage(ctypes.byref(msg))
                u32.DispatchMessageW(ctypes.byref(msg))
        finally:
            try:
                u32.UnhookWinEvent(hook)
            except Exception:
                pass
            with _hook_lock:
                if _hook_thread_id == my_tid:
                    _hook_thread_id = 0
                    if _hook_tray_hwnd == tray_key:
                        _hook_tray_hwnd = 0

    t = threading.Thread(target=_run_hook_loop, name="sw-taskbar-hook", daemon=True)
    with _hook_lock:
        _hook_thread = t
    t.start()


def register_widget_stream(widget_hwnd: int | None) -> None:
    global _active_widget_hwnd
    if sys.platform != "win32" or not widget_hwnd:
        return
    with _hook_lock:
        _active_widget_hwnd = int(widget_hwnd)
    _wakeup_event.set()


def unregister_widget_stream(widget_hwnd: int | None) -> None:
    global _active_widget_hwnd
    if sys.platform != "win32":
        return
    with _hook_lock:
        if widget_hwnd is None or _active_widget_hwnd == int(widget_hwnd):
            _active_widget_hwnd = 0
            _stop_hook_thread_locked()
    _cancel_interpolation()


def _vcall(ptr: int, index: int, restype: Any, argtypes: list[Any], *args: Any) -> Any:
    vtable = ctypes.cast(ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    fn = ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)(vtable[index])
    return fn(ptr, *args)


def _get_thread_uia() -> int | None:
    if sys.platform != "win32":
        return None
    cached = getattr(_uia_tls, "uia", None)
    if cached:
        return int(cached)

    import ctypes.wintypes as wt

    class GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", wt.DWORD),
            ("Data2", wt.WORD),
            ("Data3", wt.WORD),
            ("Data4", ctypes.c_ubyte * 8),
        ]

    def _make_guid(s: str) -> GUID:
        parts = s.strip("{}").split("-")
        d1 = int(parts[0], 16)
        d2 = int(parts[1], 16)
        d3 = int(parts[2], 16)
        b = bytes.fromhex(parts[3] + parts[4])
        return GUID(d1, d2, d3, (ctypes.c_ubyte * 8)(*b))

    try:
        ole32 = ctypes.windll.ole32
        ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, wt.DWORD]
        ole32.CoInitializeEx.restype = ctypes.c_long
        ole32.CoCreateInstance.argtypes = [
            ctypes.POINTER(GUID),
            ctypes.c_void_p,
            wt.DWORD,
            ctypes.POINTER(GUID),
            ctypes.POINTER(ctypes.c_void_p),
        ]
        ole32.CoCreateInstance.restype = ctypes.c_long

        # COINIT_MULTITHREADED = 0x0 (ignore RPC_E_CHANGED_MODE)
        ole32.CoInitializeEx(None, 0x0)

        clsid = _make_guid("ff48dba4-60ef-4201-aa87-54103eef594e")
        iid = _make_guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee")
        uia = ctypes.c_void_p()
        hr = ole32.CoCreateInstance(
            ctypes.byref(clsid), None, 1, ctypes.byref(iid), ctypes.byref(uia)
        )
        if hr == 0 and uia.value:
            _uia_tls.uia = int(uia.value)
            return int(uia.value)
    except Exception:
        pass
    return None


def _get_start_button_left_px(
    tray_hwnd: int,
    scale: float,
    skip_query: bool = False,
) -> int | None:
    """
    Returns live physical X (left edge) of Windows 11 StartButton via pure ctypes IUIAutomation,
    falling back to classic Start child HWND when UIA does not return a valid rect.
    Throttled to every 0.15s and skips COM completely while the taskbar is sliding.
    """
    global _cached_tray_hwnd, _cached_start_elem, _last_start_query_at, _last_start_left_px

    now = time.monotonic()
    with _start_cache_lock:
        if skip_query and tray_hwnd == _cached_tray_hwnd and _last_start_left_px is not None:
            return _last_start_left_px
        if (
            tray_hwnd == _cached_tray_hwnd
            and (now - _last_start_query_at) < _START_QUERY_INTERVAL_SEC
        ):
            return _last_start_left_px

    import ctypes.wintypes as wt

    left_px: int | None = None

    with _uia_lock:
        try:
            uia = _get_thread_uia()
            if uia:
                elem = _cached_start_elem if tray_hwnd == _cached_tray_hwnd else 0

                if elem:
                    rc = wt.RECT()
                    hr_rc = _vcall(
                        elem, 43, ctypes.c_long, [ctypes.POINTER(wt.RECT)], ctypes.byref(rc)
                    )
                    if hr_rc == 0 and rc.right > rc.left and rc.bottom > rc.top:
                        left_px = int(rc.left)
                    else:
                        try:
                            _vcall(elem, 2, wt.ULONG, [])
                        except Exception:
                            pass
                        elem = 0

                if not elem:
                    oleaut32 = ctypes.windll.oleaut32
                    oleaut32.SysAllocString.argtypes = [wt.LPCWSTR]
                    oleaut32.SysAllocString.restype = ctypes.c_void_p
                    oleaut32.SysFreeString.argtypes = [ctypes.c_void_p]

                    class VARIANT(ctypes.Structure):
                        _fields_ = [
                            ("vt", wt.WORD),
                            ("wReserved1", wt.WORD),
                            ("wReserved2", wt.WORD),
                            ("wReserved3", wt.WORD),
                            ("bstrVal", ctypes.c_void_p),
                            ("pad", ctypes.c_void_p),
                        ]

                    tray_el = ctypes.c_void_p()
                    # IUIAutomation::ElementFromHandle = index 6
                    hr_el = _vcall(
                        uia,
                        6,
                        ctypes.c_long,
                        [wt.HWND, ctypes.POINTER(ctypes.c_void_p)],
                        tray_hwnd,
                        ctypes.byref(tray_el),
                    )
                    if hr_el == 0 and tray_el.value:
                        bstr = oleaut32.SysAllocString("StartButton")
                        var = VARIANT()
                        var.vt = 8  # VT_BSTR
                        var.bstrVal = bstr
                        cond = ctypes.c_void_p()
                        found = ctypes.c_void_p()
                        try:
                            # CreatePropertyCondition = index 23, UIA_AutomationIdPropertyId = 30011
                            hr_cond = _vcall(
                                uia,
                                23,
                                ctypes.c_long,
                                [ctypes.c_int, VARIANT, ctypes.POINTER(ctypes.c_void_p)],
                                30011,
                                var,
                                ctypes.byref(cond),
                            )
                            if hr_cond == 0 and cond.value:
                                # FindFirst = index 5, TreeScope_Descendants = 4
                                hr_find = _vcall(
                                    tray_el.value,
                                    5,
                                    ctypes.c_long,
                                    [ctypes.c_int, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)],
                                    4,
                                    cond.value,
                                    ctypes.byref(found),
                                )
                                if hr_find == 0 and found.value:
                                    rc = wt.RECT()
                                    hr_rc = _vcall(
                                        found.value,
                                        43,
                                        ctypes.c_long,
                                        [ctypes.POINTER(wt.RECT)],
                                        ctypes.byref(rc),
                                    )
                                    if hr_rc == 0 and rc.right > rc.left and rc.bottom > rc.top:
                                        left_px = int(rc.left)
                                        elem = int(found.value)
                                        found = ctypes.c_void_p()  # Ownership transferred to cache
                        finally:
                            if found.value:
                                _vcall(found.value, 2, wt.ULONG, [])
                            if cond.value:
                                _vcall(cond.value, 2, wt.ULONG, [])
                            _vcall(tray_el.value, 2, wt.ULONG, [])
                            if bstr:
                                oleaut32.SysFreeString(bstr)

                with _start_cache_lock:
                    _cached_tray_hwnd = tray_hwnd
                    _cached_start_elem = elem
        except Exception:
            with _start_cache_lock:
                _cached_start_elem = 0

    # Fallback: classic Win32 "Start" child HWND inside Shell_TrayWnd
    if left_px is None:
        try:
            u32 = ctypes.windll.user32
            u32.FindWindowExW.argtypes = [wt.HWND, wt.HWND, wt.LPCWSTR, wt.LPCWSTR]
            u32.FindWindowExW.restype = wt.HWND
            start_hwnd = u32.FindWindowExW(tray_hwnd, None, "Start", None)
            if start_hwnd:
                srect = wt.RECT()
                if u32.GetWindowRect(start_hwnd, ctypes.byref(srect)) and srect.right > srect.left:
                    left_px = int(srect.left)
        except Exception:
            pass

    with _start_cache_lock:
        _cached_tray_hwnd = tray_hwnd
        _last_start_query_at = now
        _last_start_left_px = left_px

    return left_px


def _get_tray_notify_anchor_left_px(
    tray_hwnd: int,
    mon_left_px: int,
    scale: float,
    is_win10: bool,
    skip_query: bool = False,
) -> int | None:
    """
    Returns the left X edge (physical px) of the Windows notification area (TrayNotifyWnd),
    or ReBarWindow32.right on Windows 10 when smaller (to stay left of News & Interests).
    """
    global _last_tray_notify_left_px

    if sys.platform != "win32" or not tray_hwnd:
        return None

    now = time.monotonic()
    with _start_cache_lock:
        if skip_query and tray_hwnd == _cached_tray_hwnd and _last_tray_notify_left_px is not None:
            return _last_tray_notify_left_px
        if (
            tray_hwnd == _cached_tray_hwnd
            and (now - _last_start_query_at) < _START_QUERY_INTERVAL_SEC
            and _last_tray_notify_left_px is not None
        ):
            return _last_tray_notify_left_px

    import ctypes.wintypes as wt

    notify_left: int | None = None
    try:
        u32 = ctypes.windll.user32
        u32.FindWindowExW.argtypes = [wt.HWND, wt.HWND, wt.LPCWSTR, wt.LPCWSTR]
        u32.FindWindowExW.restype = wt.HWND
        u32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
        u32.GetWindowRect.restype = wt.BOOL

        notify_hwnd = u32.FindWindowExW(tray_hwnd, None, "TrayNotifyWnd", None)
        if notify_hwnd:
            nrc = wt.RECT()
            if u32.GetWindowRect(notify_hwnd, ctypes.byref(nrc)) and nrc.right > nrc.left:
                notify_left = int(nrc.left)

        if is_win10:
            rebar_hwnd = u32.FindWindowExW(tray_hwnd, None, "ReBarWindow32", None)
            if rebar_hwnd:
                rrc = wt.RECT()
                if u32.GetWindowRect(rebar_hwnd, ctypes.byref(rrc)) and rrc.right > rrc.left:
                    min_valid = mon_left_px + round((PILL_WIDTH_DIP + 120) * (scale or 1.0))
                    if rrc.right > min_valid and (notify_left is None or rrc.right <= notify_left):
                        notify_left = int(rrc.right)
    except Exception:
        pass

    with _start_cache_lock:
        _last_tray_notify_left_px = notify_left
    return notify_left


def sync_widget_transform(
    widget_hwnd: int,
    state: dict[str, Any],
    force_zorder: bool = False,
    allow_zorder: bool = True,
) -> None:
    """
    Moves the widget window in physical pixels via SWP_NOZORDER so higher Z-band Shell windows
    never reject the move, and separately throttles Z-order placement above Shell_TrayWnd.
    """
    if sys.platform != "win32" or not widget_hwnd or not state.get("found"):
        return

    hwnd_key = int(widget_hwnd)
    with _expanded_hwnds_lock:
        is_expanded = hwnd_key in _expanded_hwnds

    if not is_expanded and is_interpolating(hwnd_key):
        return

    now = time.monotonic()
    tray_top_px = int(state.get("top_px", 0))
    tray_height_px = int(state.get("height_px", 48))
    live_tray_hwnd = 0

    import ctypes.wintypes as wt

    try:
        u32 = ctypes.windll.user32
        u32.FindWindowW.argtypes = [wt.LPCWSTR, wt.LPCWSTR]
        u32.FindWindowW.restype = wt.HWND
        u32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
        u32.GetWindowRect.restype = wt.BOOL
        live_tray_hwnd = int(u32.FindWindowW("Shell_TrayWnd", None) or 0)
        if live_tray_hwnd and not is_expanded:
            live_rc = wt.RECT()
            if u32.GetWindowRect(live_tray_hwnd, ctypes.byref(live_rc)):
                # Use LIVE Shell_TrayWnd rect so a stale snapshot never rewinds Y after hide completes
                tray_top_px = int(live_rc.top)
                live_h = int(live_rc.bottom - live_rc.top)
                if live_h > 0:
                    tray_height_px = live_h
    except Exception:
        pass

    with _hook_lock:
        recent_hook = (now - _last_hook_tick_at) < 0.2
        hook_top = _last_hook_top_px
    skip_move = (
        recent_hook
        and not is_expanded
        and not force_zorder
        and hook_top is not None
        and tray_top_px == hook_top
    )

    if not skip_move:
        win_left_px, win_top_px = compute_widget_rect_px(
            tray_top_px=tray_top_px,
            tray_height_px=tray_height_px,
            mon_left_px=int(state.get("mon_left_px", 0)),
            mon_right_px=int(state.get("mon_right_px", 1920)),
            mon_bottom_px=int(state.get("mon_bottom_px", 1080)),
            start_left_px=state.get("start_left_px"),
            scale=float(state.get("scale", 1.0) or 1.0),
            expanded=is_expanded,
            tray_notify_left_px=state.get("tray_notify_left_px"),
            pill_height_dip=state.get("pill_height_dip"),
            is_win10=bool(state.get("is_win10", False)),
        )

        with _last_transform_lock:
            prev_pos = _last_transform.get(hwnd_key)
        if prev_pos != (win_left_px, win_top_px):
            _move_widget_px(hwnd_key, win_left_px, win_top_px)

    if allow_zorder and not is_expanded and live_tray_hwnd:
        with _last_transform_lock:
            last_z = _last_zorder_at.get(hwnd_key, 0.0)
        if force_zorder or (now - last_z) >= _ZORDER_INTERVAL_SEC:
            try:
                _sync_zorder_only(hwnd_key, live_tray_hwnd)
                with _last_transform_lock:
                    _last_zorder_at[hwnd_key] = now
            except Exception:
                pass


def sync_widget_zorder(widget_hwnd: int, expanded: bool | None = None) -> None:
    """
    Seats the widget window directly above Shell_TrayWnd in Z-order (like part of the taskbar),
    so Start Menu, context menus, jump lists, tooltips, and fullscreen apps stay above it.
    Tracks expanded state so periodic sync never pushes an open popup card behind active windows.
    """
    if sys.platform != "win32" or not widget_hwnd:
        return

    hwnd_key = int(widget_hwnd)
    with _expanded_hwnds_lock:
        if expanded is True:
            _expanded_hwnds.add(hwnd_key)
            _cancel_interpolation()
            return
        if expanded is False:
            _expanded_hwnds.discard(hwnd_key)
            with _last_transform_lock:
                _last_transform.pop(hwnd_key, None)
                _last_zorder_at.pop(hwnd_key, None)
        if hwnd_key in _expanded_hwnds:
            return

    import ctypes.wintypes as wt

    try:
        u32 = ctypes.windll.user32
        u32.FindWindowW.argtypes = [wt.LPCWSTR, wt.LPCWSTR]
        u32.FindWindowW.restype = wt.HWND
        u32.IsWindow.argtypes = [wt.HWND]
        u32.IsWindow.restype = wt.BOOL

        if not u32.IsWindow(hwnd_key):
            return

        tray_hwnd = u32.FindWindowW("Shell_TrayWnd", None)
        if tray_hwnd:
            _sync_zorder_only(hwnd_key, int(tray_hwnd))
            with _last_transform_lock:
                _last_zorder_at[hwnd_key] = time.monotonic()
    except Exception:
        pass


def _empty_state(supported: bool) -> dict[str, Any]:
    win10 = _is_windows_10()
    return {
        "supported": supported,
        "found": False,
        "visible": True,
        "auto_hide": False,
        "fullscreen": False,
        "is_win10": win10,
        "taskbar_style": "win10" if win10 else "win11",
        "pill_height_dip": 32 if win10 else PILL_HEIGHT_DIP,
        "top_dip": 0,
        "bottom_dip": 0,
        "mon_bottom_dip": 0,
        "height_dip": 40 if win10 else 48,
        "visible_height_dip": 40 if win10 else 48,
        "start_left_dip": None,
        "tray_notify_left_dip": None,
        "scale": 1.0,
        "top_px": 0,
        "bottom_px": 0,
        "mon_left_px": 0,
        "mon_right_px": 0,
        "mon_bottom_px": 0,
        "height_px": 40 if win10 else 48,
        "visible_px": 40 if win10 else 48,
        "start_left_px": None,
        "tray_notify_left_px": None,
    }


def get_taskbar_state(
    exclude_pids: set[int] | None = None,
    prev_visible: bool | None = None,
    is_animating: bool = False,
) -> dict[str, Any]:
    """
    Returns live Windows taskbar (Shell_TrayWnd) visibility, bounds (DIP and physical px),
    and Start button X. Safe cross-platform fallback when not on Windows or non-interactive.
    """
    if sys.platform != "win32":
        return _empty_state(supported=False)

    import ctypes.wintypes as wt

    _ensure_dpi_aware()
    excluded = exclude_pids or set()

    class APPBARDATA(ctypes.Structure):
        _fields_ = [
            ("cbSize", wt.DWORD),
            ("hWnd", wt.HWND),
            ("uCallbackMessage", wt.UINT),
            ("uEdge", wt.UINT),
            ("rc", wt.RECT),
            ("lParam", wt.LPARAM),
        ]

    class MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wt.DWORD),
            ("rcMonitor", wt.RECT),
            ("rcWork", wt.RECT),
            ("dwFlags", wt.DWORD),
        ]

    try:
        u32 = ctypes.windll.user32
        sh32 = ctypes.windll.shell32

        u32.FindWindowW.argtypes = [wt.LPCWSTR, wt.LPCWSTR]
        u32.FindWindowW.restype = wt.HWND
        u32.GetWindowRect.argtypes = [wt.HWND, ctypes.POINTER(wt.RECT)]
        u32.GetWindowRect.restype = wt.BOOL
        u32.IsWindowVisible.argtypes = [wt.HWND]
        u32.IsWindowVisible.restype = wt.BOOL
        u32.MonitorFromWindow.argtypes = [wt.HWND, wt.DWORD]
        u32.MonitorFromWindow.restype = wt.HMONITOR
        u32.GetMonitorInfoW.argtypes = [wt.HMONITOR, ctypes.POINTER(MONITORINFO)]
        u32.GetMonitorInfoW.restype = wt.BOOL
        u32.GetForegroundWindow.argtypes = []
        u32.GetForegroundWindow.restype = wt.HWND
        u32.GetClassNameW.argtypes = [wt.HWND, wt.LPWSTR, ctypes.c_int]
        u32.GetClassNameW.restype = ctypes.c_int
        u32.GetWindowThreadProcessId.argtypes = [wt.HWND, ctypes.POINTER(wt.DWORD)]
        u32.GetWindowThreadProcessId.restype = wt.DWORD
        u32.IsZoomed.argtypes = [wt.HWND]
        u32.IsZoomed.restype = wt.BOOL
        u32.GetWindowLongW.argtypes = [wt.HWND, ctypes.c_int]
        u32.GetWindowLongW.restype = ctypes.c_long

        hwnd = u32.FindWindowW("Shell_TrayWnd", None)
        if not hwnd:
            return _empty_state(supported=True)

        tray_rect = wt.RECT()
        if not u32.GetWindowRect(hwnd, ctypes.byref(tray_rect)):
            return _empty_state(supported=True)

        is_win_visible = bool(u32.IsWindowVisible(hwnd))

        dpi = 96
        if hasattr(u32, "GetDpiForWindow"):
            u32.GetDpiForWindow.argtypes = [wt.HWND]
            u32.GetDpiForWindow.restype = wt.UINT
            raw_dpi = int(u32.GetDpiForWindow(hwnd) or 96)
            if raw_dpi > 0:
                dpi = raw_dpi
        scale = dpi / 96.0

        # MONITOR_DEFAULTTOPRIMARY = 1
        hmon = u32.MonitorFromWindow(hwnd, 1)
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        has_mon = bool(u32.GetMonitorInfoW(hmon, ctypes.byref(mi)))
        mon_rect = mi.rcMonitor if has_mon else tray_rect

        # ABM_GETSTATE = 4, ABS_AUTOHIDE = 1
        abd = APPBARDATA()
        abd.cbSize = ctypes.sizeof(APPBARDATA)
        appbar_state = int(sh32.SHAppBarMessage(4, ctypes.byref(abd)) or 0)
        auto_hide = bool(appbar_state & 1)

        visible_px = max(
            0, min(tray_rect.bottom, mon_rect.bottom) - max(tray_rect.top, mon_rect.top)
        )
        height_px = max(0, tray_rect.bottom - tray_rect.top)
        top_dip = round(tray_rect.top / scale)
        bottom_dip = round(tray_rect.bottom / scale)
        mon_bottom_dip = round(mon_rect.bottom / scale)
        is_win10 = _is_windows_10()
        height_dip = round(height_px / scale)
        visible_height_dip = round(visible_px / scale)
        pill_height_dip = compute_pill_height_dip(height_dip, is_win10)

        # Keep cached monitor geometry fresh for the WinEventHook thread
        with _cached_geom_lock:
            _cached_geom.update(
                {
                    "mon_left_px": int(mon_rect.left),
                    "mon_right_px": int(mon_rect.right),
                    "mon_bottom_px": int(mon_rect.bottom),
                    "height_px": int(height_px),
                    "scale": float(scale),
                    "pill_height_dip": int(pill_height_dip),
                    "is_win10": bool(is_win10),
                }
            )

        with _hook_lock:
            active_w_hwnd = _active_widget_hwnd
            current_hook_tray = _hook_tray_hwnd
        if active_w_hwnd and current_hook_tray != int(hwnd):
            _start_win_event_hook_for_tray(int(hwnd))

        # Detect true fullscreen app covering the taskbar monitor
        fullscreen = False
        try:
            qstate = ctypes.c_int(0)
            if sh32.SHQueryUserNotificationState(ctypes.byref(qstate)) == 0:
                # 3 = QUNS_RUNNING_D3D_FULL_SCREEN, 4 = QUNS_PRESENTATION_MODE
                if qstate.value in (3, 4):
                    fullscreen = True
        except Exception:
            pass

        if not fullscreen and has_mon:
            fg = u32.GetForegroundWindow()
            if fg and fg != hwnd:
                fg_pid = wt.DWORD(0)
                u32.GetWindowThreadProcessId(fg, ctypes.byref(fg_pid))
                if int(fg_pid.value) not in excluded:
                    fg_mon = u32.MonitorFromWindow(fg, 0)
                    if fg_mon == hmon:
                        cls_buf = ctypes.create_unicode_buffer(128)
                        u32.GetClassNameW(fg, cls_buf, 128)
                        cls_name = cls_buf.value
                        if cls_name not in _IGNORED_FULLSCREEN_CLASSES:
                            fg_rect = wt.RECT()
                            if u32.GetWindowRect(fg, ctypes.byref(fg_rect)):
                                if (
                                    fg_rect.left <= mon_rect.left + 2
                                    and fg_rect.top <= mon_rect.top + 2
                                    and fg_rect.right >= mon_rect.right - 2
                                    and fg_rect.bottom >= mon_rect.bottom - 2
                                ):
                                    is_zoomed = bool(u32.IsZoomed(fg))
                                    style = int(u32.GetWindowLongW(fg, -16))  # GWL_STYLE
                                    if _is_fullscreen_style(is_zoomed, style):
                                        fullscreen = True

        tray_notify_left_px = _get_tray_notify_anchor_left_px(
            int(hwnd), int(mon_rect.left), scale, is_win10, skip_query=is_animating
        )
        tray_notify_left_dip = (
            round(tray_notify_left_px / scale) if tray_notify_left_px is not None else None
        )
        start_left_px = _get_start_button_left_px(
            int(hwnd), scale, skip_query=is_animating
        )
        start_left_dip = round(start_left_px / scale) if start_left_px is not None else None

        vis_threshold_px = max(4, round(4 * scale))
        visible = is_win_visible and (not fullscreen) and (visible_px >= vis_threshold_px)

        # Fallback smooth hide ONLY if WinEventHook did not already smoothly animate the slide
        with _hook_lock:
            hook_idle_long_enough = (time.monotonic() - _last_hook_tick_at) >= 1.0

        if (
            hook_idle_long_enough
            and prev_visible is True
            and not visible
            and is_win_visible
            and not fullscreen
            and active_w_hwnd
        ):
            with _expanded_hwnds_lock:
                is_exp = active_w_hwnd in _expanded_hwnds
            if not is_exp and not is_interpolating(active_w_hwnd):
                actual_win_y: int | None = None
                try:
                    w_rc = wt.RECT()
                    if u32.GetWindowRect(active_w_hwnd, ctypes.byref(w_rc)):
                        actual_win_y = int(w_rc.top)
                except Exception:
                    actual_win_y = None

                if actual_win_y is not None:
                    _, resting_y = compute_widget_rect_px(
                        tray_top_px=int(mon_rect.bottom - height_px),
                        tray_height_px=int(height_px),
                        mon_left_px=int(mon_rect.left),
                        mon_right_px=int(mon_rect.right),
                        mon_bottom_px=int(mon_rect.bottom),
                        start_left_px=start_left_px,
                        scale=scale,
                        expanded=False,
                        tray_notify_left_px=tray_notify_left_px,
                        pill_height_dip=pill_height_dip,
                        is_win10=is_win10,
                    )
                    hidden_x, hidden_y = compute_widget_rect_px(
                        tray_top_px=int(tray_rect.top),
                        tray_height_px=int(height_px),
                        mon_left_px=int(mon_rect.left),
                        mon_right_px=int(mon_rect.right),
                        mon_bottom_px=int(mon_rect.bottom),
                        start_left_px=start_left_px,
                        scale=scale,
                        expanded=False,
                        tray_notify_left_px=tray_notify_left_px,
                        pill_height_dip=pill_height_dip,
                        is_win10=is_win10,
                    )
                    if abs(actual_win_y - resting_y) < 12 and hidden_y > resting_y + 12:
                        _start_smooth_slide(
                            active_w_hwnd,
                            hidden_x,
                            actual_win_y,
                            hidden_y,
                            duration_ms=_SMOOTH_SLIDE_MS,
                            is_hiding=True,
                        )
                        _record_trace(
                            "poll_jump",
                            int(tray_rect.top),
                            int(visible_px),
                            int(hidden_y - actual_win_y),
                            hidden_y,
                            True,
                        )

        # Keep visible=True until the smooth slide off-screen completes
        with _interp_lock:
            hold_visible = time.monotonic() < _interp_hide_until
        if hold_visible and not fullscreen and is_win_visible:
            visible = True

        return {
            "supported": True,
            "found": True,
            "visible": visible,
            "auto_hide": auto_hide,
            "fullscreen": fullscreen,
            "is_win10": is_win10,
            "taskbar_style": "win10" if is_win10 else "win11",
            "pill_height_dip": pill_height_dip,
            "top_dip": top_dip,
            "bottom_dip": bottom_dip,
            "mon_bottom_dip": mon_bottom_dip,
            "height_dip": height_dip,
            "visible_height_dip": visible_height_dip,
            "start_left_dip": start_left_dip,
            "tray_notify_left_dip": tray_notify_left_dip,
            "scale": round(scale, 3),
            "top_px": int(tray_rect.top),
            "bottom_px": int(tray_rect.bottom),
            "mon_left_px": int(mon_rect.left),
            "mon_right_px": int(mon_rect.right),
            "mon_bottom_px": int(mon_rect.bottom),
            "height_px": int(height_px),
            "visible_px": int(visible_px),
            "start_left_px": start_left_px,
            "tray_notify_left_px": tray_notify_left_px,
        }
    except Exception:
        return _empty_state(supported=True)
