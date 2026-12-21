from __future__ import annotations

import ctypes
import sys
import threading
import time
from typing import Any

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
_START_QUERY_INTERVAL_SEC = 0.12
_expanded_hwnds_lock = threading.Lock()
_expanded_hwnds: set[int] = set()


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


def _get_start_button_left_px(tray_hwnd: int, scale: float) -> int | None:
    """
    Returns live physical X (left edge) of Windows 11 StartButton via pure ctypes IUIAutomation,
    falling back to classic Start child HWND when UIA does not return a valid rect.
    Throttled to every 0.12s and caches element pointer safely per Shell_TrayWnd.
    """
    global _cached_tray_hwnd, _cached_start_elem, _last_start_query_at, _last_start_left_px

    now = time.monotonic()
    with _start_cache_lock:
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


def sync_widget_zorder(widget_hwnd: int, expanded: bool | None = None) -> None:
    """
    Seats the widget window directly above Shell_TrayWnd in Z-order (like part of the taskbar),
    so Start Menu, context menus, jump lists, tooltips, and fullscreen apps stay above it.
    Tracks expanded state so periodic SSE sync never pushes an open popup card behind active windows.
    """
    if sys.platform != "win32" or not widget_hwnd:
        return

    with _expanded_hwnds_lock:
        if expanded is True:
            _expanded_hwnds.add(int(widget_hwnd))
            return
        if expanded is False:
            _expanded_hwnds.discard(int(widget_hwnd))
        if int(widget_hwnd) in _expanded_hwnds:
            return

    import ctypes.wintypes as wt

    try:
        u32 = ctypes.windll.user32
        u32.FindWindowW.argtypes = [wt.LPCWSTR, wt.LPCWSTR]
        u32.FindWindowW.restype = wt.HWND
        u32.GetWindow.argtypes = [wt.HWND, wt.UINT]
        u32.GetWindow.restype = wt.HWND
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

        if not u32.IsWindow(widget_hwnd):
            return

        tray_hwnd = u32.FindWindowW("Shell_TrayWnd", None)
        if not tray_hwnd:
            return

        # GW_HWNDPREV = 3
        prev_hwnd = u32.GetWindow(tray_hwnd, 3)
        if prev_hwnd == widget_hwnd:
            return

        # HWND_TOPMOST = -1; SWP_NOSIZE (0x1) | SWP_NOMOVE (0x2) | SWP_NOACTIVATE (0x10)
        insert_after = prev_hwnd if prev_hwnd else ctypes.c_void_p(-1)
        u32.SetWindowPos(widget_hwnd, insert_after, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)
    except Exception:
        pass


def get_taskbar_state(
    exclude_pids: set[int] | None = None,
    prev_visible: bool | None = None,
) -> dict[str, Any]:
    """
    Returns live Windows taskbar (Shell_TrayWnd) visibility, resting bounds, and Start button X
    in DIP coordinates. Safe cross-platform fallback when not on Windows or non-interactive.
    """
    if sys.platform != "win32":
        return {
            "supported": False,
            "found": False,
            "visible": True,
            "auto_hide": False,
            "fullscreen": False,
            "top_dip": 0,
            "bottom_dip": 0,
            "mon_bottom_dip": 0,
            "height_dip": 48,
            "visible_height_dip": 48,
            "start_left_dip": None,
            "scale": 1.0,
        }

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

        hwnd = u32.FindWindowW("Shell_TrayWnd", None)
        if not hwnd:
            return {
                "supported": True,
                "found": False,
                "visible": True,
                "auto_hide": False,
                "fullscreen": False,
                "top_dip": 0,
                "bottom_dip": 0,
                "mon_bottom_dip": 0,
                "height_dip": 48,
                "visible_height_dip": 48,
                "start_left_dip": None,
                "scale": 1.0,
            }

        tray_rect = wt.RECT()
        if not u32.GetWindowRect(hwnd, ctypes.byref(tray_rect)):
            return {
                "supported": True,
                "found": False,
                "visible": True,
                "auto_hide": False,
                "fullscreen": False,
                "top_dip": 0,
                "bottom_dip": 0,
                "mon_bottom_dip": 0,
                "height_dip": 48,
                "visible_height_dip": 48,
                "start_left_dip": None,
                "scale": 1.0,
            }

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
        height_dip = round(height_px / scale)
        visible_height_dip = round(visible_px / scale)

        # Detect fullscreen app covering the taskbar monitor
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
                                    fullscreen = True

        # Visibility hysteresis to eliminate edge flicker while auto-hide animates
        if prev_visible is True:
            hide_threshold = max(10, height_dip - 12)
            visible = is_win_visible and (not fullscreen) and (visible_height_dip > hide_threshold)
        else:
            visible = is_win_visible and (not fullscreen) and (visible_height_dip >= 18)

        start_left_px = _get_start_button_left_px(int(hwnd), scale)
        start_left_dip = round(start_left_px / scale) if start_left_px is not None else None

        return {
            "supported": True,
            "found": True,
            "visible": visible,
            "auto_hide": auto_hide,
            "fullscreen": fullscreen,
            "top_dip": top_dip,
            "bottom_dip": bottom_dip,
            "mon_bottom_dip": mon_bottom_dip,
            "height_dip": height_dip,
            "visible_height_dip": visible_height_dip,
            "start_left_dip": start_left_dip,
            "scale": round(scale, 3),
        }
    except Exception:
        return {
            "supported": True,
            "found": False,
            "visible": True,
            "auto_hide": False,
            "fullscreen": False,
            "top_dip": 0,
            "bottom_dip": 0,
            "mon_bottom_dip": 0,
            "height_dip": 48,
            "visible_height_dip": 48,
            "start_left_dip": None,
            "scale": 1.0,
        }
