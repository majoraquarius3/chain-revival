extends RefCounted
## Optional Windows protocol activation. A link identifies a public lobby only;
## it never provides credentials, a game server address, or a privileged join.

const URI_PREFIX := "chainrevival://join/"
const PUBLIC_LOBBY_ENDPOINT := "https://chain-revival.com/api/live-games/"
const REG_KEY := "HKEY_CURRENT_USER\\Software\\Classes\\chainrevival"
const REG_HEADER := "Windows Registry Editor Version 5.00\r\n\r\n"

static var pending_lobby_id := ""
static var confirmed := false
static var duplicate_activation := false
static var _startup_checked := false


static func parse_uri(uri: String) -> String:
	# Reject all query strings, fragments, escaping, and extra CLI arguments.
	if uri.length() != URI_PREFIX.length() + 36 or not uri.begins_with(URI_PREFIX):
		return ""
	var id := uri.substr(URI_PREFIX.length()).to_lower()
	for i in range(id.length()):
		if i in [8, 13, 18, 23]:
			if id[i] != "-":
				return ""
		elif not "0123456789abcdef".contains(id[i]):
			return ""
	return id


static func capture_startup() -> void:
	if _startup_checked:
		return
	_startup_checked = true
	if not can_register() or BuildConfig.is_survival_playtest():
		return
	var args := OS.get_cmdline_user_args()
	if args.size() != 1:
		return
	pending_lobby_id = parse_uri(args[0])
	if not pending_lobby_id.is_empty() and _another_game_is_running():
		pending_lobby_id = ""
		duplicate_activation = true


static func take_confirmed_lobby() -> String:
	if not confirmed:
		return ""
	var id := pending_lobby_id
	pending_lobby_id = ""
	confirmed = false
	return id


static func is_joinable_public_response(data: Variant, id: String) -> bool:
	var game: Variant = data.get("game", null) if data is Dictionary else null
	return (
		game is Dictionary
		and game.get("id") == id
		and game.get("status") == "waiting"
		and game.get("joinable") is bool
		and game.get("joinable")
	)


static func can_register() -> bool:
	return OS.has_feature("windows") and not OS.has_feature("editor")


static func write_registration(enable: bool) -> bool:
	if not can_register():
		return false
	var windows_dir := OS.get_environment("SystemRoot")
	if windows_dir.is_empty():
		return false
	var registry_data := registration_contents(OS.get_executable_path(), enable)
	if registry_data.is_empty():
		return false

	# .reg syntax keeps our fixed command's embedded quotes intact without
	# passing the command through a shell or interpreting any browser input.
	var temp := "user://chainrevival-protocol-%d.reg" % OS.get_process_id()
	var file := FileAccess.open(temp, FileAccess.WRITE)
	if file == null:
		return false
	file.store_16(0xfeff) # UTF-16LE BOM required by Registry Editor 5.00.
	file.store_buffer(registry_data.to_utf16_buffer())
	var wrote_ok := file.get_error() == OK
	file.close()
	var absolute := ProjectSettings.globalize_path(temp)
	var exit_code := -1
	if wrote_ok:
		exit_code = OS.execute(windows_dir.path_join("System32/reg.exe"), ["import", absolute])
	DirAccess.remove_absolute(absolute)
	return exit_code == 0


static func registration_contents(exe: String, enable: bool) -> String:
	var registry_data := REG_HEADER
	if enable:
		var exe_path := exe.replace("/", "\\")
		if exe_path.get_extension().to_lower() != "exe":
			return ""
		if exe_path.contains('"') or exe_path.contains("\r") or exe_path.contains("\n"):
			return ""
		var command := '"%s" -- "%%1"' % exe_path
		registry_data += "[%s]\r\n@=\"URL:Chain Revival\"\r\n\"URL Protocol\"=\"\"\r\n\r\n" % REG_KEY
		registry_data += "[%s\\shell\\open\\command]\r\n@=\"%s\"\r\n" % [REG_KEY, _escape_reg_string(command)]
	else:
		registry_data += "[-%s]\r\n" % REG_KEY

	return registry_data


static func _escape_reg_string(value: String) -> String:
	return value.replace("\\", "\\\\").replace('"', '\\"')


static func _another_game_is_running() -> bool:
	# When already playing, leave that instance untouched. The browser
	# landing page has a manual room-code fallback instead of forcing a join.
	var windows_dir := OS.get_environment("SystemRoot")
	if windows_dir.is_empty():
		return false
	var image := OS.get_executable_path().get_file()
	var output: Array = []
	var code := OS.execute(windows_dir.path_join("System32/tasklist.exe"), [
		"/FI", "IMAGENAME eq %s" % image, "/FO", "CSV", "/NH",
	], output)
	if code != 0 or output.is_empty():
		return false
	var prefix := ('"%s",' % image).to_lower()
	var instances := 0
	for line in str(output[0]).split("\n"):
		if line.strip_edges().to_lower().begins_with(prefix):
			instances += 1
	return instances > 1
