class_name TouchBrowser
extends RefCounted
## Keep a single Web build. A mouse-equipped desktop retains the desktop UI.

static func is_active() -> bool:
	if not OS.has_feature("web"):
		return false
	return bool(JavaScriptBridge.eval("window.matchMedia('(pointer: coarse)').matches", true))
