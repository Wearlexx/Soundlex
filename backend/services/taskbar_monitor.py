from __future__ import annotations

import ctypes
import sys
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


def get_taskbar_state(exclude_pids: set[int] | None = None) -> dict[str, Any]:
    """
    Returns live Windows taskbar (Shell_TrayWnd) visibility & DIP coordinates.
    Safe cross-platform fallback when not on Windows or in non-interactive sessions.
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
            "height_dip": 48,
            "visible_height_dip": 48,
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
                "height_dip": 48,
                "visible_height_dip": 48,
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
                "height_dip": 48,
                "visible_height_dip": 48,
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

        visible_px = max(0, min(tray_rect.bottom, mon_rect.bottom) - max(tray_rect.top, mon_rect.top))
        height_px = max(0, tray_rect.bottom - tray_rect.top)
        top_dip = round(tray_rect.top / scale)
        bottom_dip = round(tray_rect.bottom / scale)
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

        visible = is_win_visible and (visible_height_dip >= 12) and (not fullscreen)
        return {
            "supported": True,
            "found": True,
            "visible": visible,
            "auto_hide": auto_hide,
            "fullscreen": fullscreen,
            "top_dip": top_dip,
            "bottom_dip": bottom_dip,
            "height_dip": height_dip,
            "visible_height_dip": visible_height_dip,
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
            "height_dip": 48,
            "visible_height_dip": 48,
            "scale": 1.0,
        }
