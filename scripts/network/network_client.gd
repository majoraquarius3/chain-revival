extends Node
## WebSocket client for LOCAL_MULTIPLAYER.
##
## Godot does NOT start the Node server. Run it manually first:
##   cd server && npm run dev
## Online solo modes launched in the editor connect to ws://127.0.0.1:3000.

## Default server URL. Override with --server=ws://192.168.x.x:3000 on the command line.
const DEFAULT_SERVER_URL := "ws://127.0.0.1:3000"
const ONLINE_SERVER_URL := "wss://chain-revival-ax0q1g.fly.dev"
var server_url: String = DEFAULT_SERVER_URL
var server_url_overridden: bool = false
var selected_map_id: String = ""
var selected_team_size: int = 1
var selected_lobby_id: String = ""
var is_training: bool = false
var match_length_sec: int = 0
var is_regimental: bool = false
var solo_mode: String = ""
var _solo_survival_difficulty := ""
var _solo_rejection: String = ""
var guest_display_name := ""
var _guest_token := ""
var _using_guest := false
var _guest_endpoint := ""
var _guest_room_request := ""
var guest_room_code := ""
var guest_room_error := ""
const CLIENT_NAME := "Godot Client"
const DevGuestScript := preload("res://scripts/network/dev_guest.gd")
const DEFAULT_CONNECT_TIMEOUT_SEC := 5.0
const DEFAULT_SIDE_REQUEST_TIMEOUT_SEC := 5.0
const DEFAULT_SNAPSHOT_TIMEOUT_SEC := 5.0
const DEFAULT_MOVE_TIMEOUT_SEC := 3.0
const ActionResultClass := preload("res://scripts/core/action_result.gd")
const MoveCommandClass := preload("res://scripts/commands/move_command.gd")
const FaceCommandClass := preload("res://scripts/commands/face_command.gd")
const PositionCommandClass := preload("res://scripts/commands/position_command.gd")
const FireControlCommandClass := preload("res://scripts/commands/fire_control_command.gd")
const FireCommandClass := preload("res://scripts/commands/fire_command.gd")
const GrenadeCommandClass := preload("res://scripts/commands/grenade_command.gd")
const AuthoritativeSyncClass := preload("res://scripts/network/authoritative_sync.gd")
const RejoinStoreClass := preload("res://scripts/network/rejoin_store.gd")

signal connection_changed(connected: bool)
signal status_changed(status_text: String)
signal side_assigned(side_name: String)
signal side_denied(reason: String)
signal match_ready
signal match_snapshot_received(snapshot: Dictionary)
signal move_result_received(result: ActionResultClass, request_id: String)
signal face_result_received(result: ActionResultClass, request_id: String)
signal position_result_received(result: ActionResultClass, request_id: String)
signal fire_control_result_received(result: ActionResultClass, request_id: String)
signal fire_at_result_received(result: ActionResultClass, request_id: String)
signal movement_tick_received(payload: Dictionary)
signal visibility_update_received(payload: Dictionary)
signal target_sync_received(payload: Dictionary)
signal combat_shots_received(payload: Dictionary)
signal grenade_thrown_received(result: ActionResultClass)
signal grenade_explode_received(payload: Dictionary)
signal stun_recovered_received(payload: Dictionary)
signal scenario_time_received(payload: Dictionary)
signal survival_reinforcements_received(payload: Dictionary)
signal vp_update_received(payload: Dictionary)
signal deployment_ended_received
signal match_ended_received(payload: Dictionary)
signal banned_from_server(reason: String)
signal kicked_from_server(reason: String)
signal kick_result_received(success: bool, reason: String)
signal player_disconnected_received(side: String, reconnect_window_sec: int)
signal player_reconnected_received(side: String)
signal reconnect_failed
signal reconnect_started
signal guest_match_resumed(snapshot: Dictionary)

var _socket := WebSocketPeer.new()
var _connected := false
var _connecting := false
var _connect_failed := false
var _side_request_pending := false
var _side_request_resolved := false
var _side_request_success := false
var match_ready_received := false
## True when the server's welcome said this connection resumed a held match slot.
var welcome_reconnected := false
var client_id: String = ""
var match_id: String = ""
var last_snapshot: Dictionary = {}
## Routine gameplay packets can be several kilobytes and arrive each frame.
const ROUTINE_GAMEPLAY_MESSAGES := {
	"movement_tick": true, "scenario_time": true, "vp_update": true,
	"visibility_update": true, "target_sync": true, "combat_shots": true,
	"move_result": true, "fire_at_result": true, "face_result": true,
	"position_result": true, "fire_control_result": true,
}
var _trace_network := false
var _pending_waits: Dictionary = {}
var _request_seq := 0
var _reconnecting := false
var _reconnect_attempts := 0
const MAX_RECONNECT_ATTEMPTS := 6
const RECONNECT_INTERVAL_SEC := 3.0
const CLIENT_RECONNECT_WINDOW_SEC := 120.0
var _reconnect_deadline_msec: int = 0


func _ready() -> void:
	set_process(false)
	## Allow LAN play via command-line: --server=ws://192.168.1.100:3000
	for arg in OS.get_cmdline_args() + OS.get_cmdline_user_args():
		if arg == "--trace-network":
			_trace_network = true
		elif arg.begins_with("--server="):
			server_url = arg.substr(9)
			server_url_overridden = true
			GameLog.log_system("[NetworkClient] Server URL override: %s" % server_url)
	## Also check for dev_server.txt in project root - drop this file to use local server.
	if not server_url_overridden and FileAccess.file_exists("res://dev_server.txt"):
		var f := FileAccess.open("res://dev_server.txt", FileAccess.READ)
		if f:
			for line in f.get_as_text().split("\n"):
				var trimmed := line.strip_edges()
				if trimmed.is_empty() or trimmed.begins_with("#"):
					continue
				server_url = trimmed
				server_url_overridden = true
				GameLog.log_system("[NetworkClient] Dev server override from file: %s" % server_url)
				break


## Solo play launched from the editor uses the local Node server, independent
## of whichever lobby address the human multiplayer browser last used.
static func select_match_endpoint(
	configured_url: String, has_override: bool, is_solo: bool, is_editor: bool, is_dev_guest: bool,
) -> String:
	if has_override or not is_solo:
		return configured_url
	if is_editor or is_dev_guest:
		return DEFAULT_SERVER_URL
	return ONLINE_SERVER_URL


## Browser account tokens only ever go to the same origin that serves the game,
## not to an address from a lobby row, a URL parameter, or a local override.
func web_match_endpoint() -> String:
	var location := JavaScriptBridge.get_interface("location")
	if not location:
		return ""
	var protocol := str(location.protocol)
	var hostname := str(location.hostname)
	if protocol == "https:":
		return "wss://%s/game/ws" % str(location.host)
	if protocol == "http:" and hostname in ["localhost", "127.0.0.1", "[::1]"]:
		return "ws://%s/game/ws" % str(location.host)
	return ""


func guest_match_endpoint() -> String:
	if OS.has_feature("web"):
		return web_match_endpoint()
	return select_match_endpoint(
		server_url, server_url_overridden, true, OS.has_feature("editor"), false,
	)


func _match_endpoint() -> String:
	if OS.has_feature("web"):
		return web_match_endpoint()
	if _using_guest:
		return guest_match_endpoint()
	return select_match_endpoint(
		server_url, server_url_overridden, not solo_mode.is_empty(), OS.has_feature("editor"), DevGuestScript.is_enabled(),
	)


func connect_for_local_multiplayer() -> void:
	if not GameModeManager.is_local_multiplayer():
		GameLog.log_system("[NetworkClient] Skipped — not in LOCAL_MULTIPLAYER mode.")
		return
	if _connected or _connecting:
		return

	_connect_failed = false
	_connecting = true
	_emit_status()
	var endpoint := _match_endpoint()
	var tls_opts: TLSOptions = null
	if endpoint.begins_with("wss://"):
		tls_opts = TLSOptions.client()
	var err := _socket.connect_to_url(endpoint, tls_opts)
	if err != OK:
		_connecting = false
		_connect_failed = true
		_emit_status()
		GameLog.log_system(
			"[NetworkClient] Connection failed to start: %s" % error_string(err)
		)
		return

	set_process(true)
	GameLog.log_system("[NetworkClient] Connecting to %s..." % endpoint)


func connect_and_wait(timeout_sec: float = DEFAULT_CONNECT_TIMEOUT_SEC) -> bool:
	if not GameModeManager.is_local_multiplayer():
		return false
	if _connected:
		return true

	connect_for_local_multiplayer()
	var deadline_msec := Time.get_ticks_msec() + int(timeout_sec * 1000.0)
	while Time.get_ticks_msec() < deadline_msec:
		await get_tree().process_frame
		if _connected:
			return true
		if _connect_failed or (not _connecting and not _connected):
			break

	if _connected:
		return true

	_reset_socket()
	GameLog.log_system(
		"[NetworkClient] Connection failed at %s." % _match_endpoint()
	)
	return false


## Only stored in this process. A fresh launch cannot resume a guest identity.
func ensure_guest_session() -> String:
	var endpoint := guest_match_endpoint()
	if not _guest_token.is_empty() and _guest_endpoint == endpoint:
		return ""
	var peer := WebSocketPeer.new()
	if endpoint.is_empty():
		return "Browser play requires HTTPS or localhost."
	if peer.connect_to_url(endpoint) != OK:
		return "Could not reach the online server."
	var sent := false
	var deadline := Time.get_ticks_msec() + 5000
	while Time.get_ticks_msec() < deadline:
		peer.poll()
		if peer.get_ready_state() == WebSocketPeer.STATE_OPEN and not sent:
			peer.send_text(JSON.stringify({"type": "guest_session"}))
			sent = true
		while peer.get_available_packet_count() > 0:
			var response: Variant = _parse_json_object(peer.get_packet().get_string_from_utf8())
			if not response is Dictionary:
				continue
			match str(response.get("type", "")):
				"guest_session":
					var token := str(response.get("token", ""))
					var display := str(response.get("name", ""))
					if token.length() == 64 and display.begins_with("Guest-"):
						_guest_token = token
						_guest_endpoint = endpoint
						guest_display_name = display
						peer.close()
						return ""
				"guest_rejected":
					peer.close()
					return str(response.get("reason", "Guest play is unavailable."))
		if peer.get_ready_state() == WebSocketPeer.STATE_CLOSED:
			break
		await get_tree().process_frame
	peer.close()
	return "Guest play is unavailable on this server."


func is_guest_match() -> bool:
	return _using_guest


func connect_guest_room(room_request: String) -> String:
	disconnect_from_server()
	var error := await ensure_guest_session()
	if not error.is_empty():
		return error
	_using_guest = true
	_guest_room_request = room_request
	if not await connect_and_wait():
		return guest_room_error if not guest_room_error.is_empty() else "Could not connect to the guest room."
	var deadline := Time.get_ticks_msec() + 5000
	while Time.get_ticks_msec() < deadline:
		if not guest_room_error.is_empty():
			return guest_room_error
		if not guest_room_code.is_empty():
			return ""
		if not _connected:
			break
		await get_tree().process_frame
	return "The server did not open the guest room."


func start_solo_and_wait(mode: String, as_guest := false, difficulty := "") -> String:
	disconnect_from_server()
	if as_guest:
		var error := await ensure_guest_session()
		if not error.is_empty():
			return error
		_using_guest = true
	solo_mode = mode
	_solo_survival_difficulty = difficulty
	var endpoint := _match_endpoint()
	if not await connect_and_wait():
		if endpoint == DEFAULT_SERVER_URL:
			return "Could not connect to %s. Run npm run dev from the server folder, then try again." % endpoint
		return "Could not connect to the match server at %s." % endpoint
	var deadline := Time.get_ticks_msec() + int(DEFAULT_SNAPSHOT_TIMEOUT_SEC * 1000.0)
	while Time.get_ticks_msec() < deadline:
		if not _solo_rejection.is_empty():
			return _solo_rejection
		if not _connected:
			return "The server closed the solo session."
		if match_ready_received and PlayerSides.has_assignment() and not last_snapshot.is_empty():
			if not _solo_survival_difficulty.is_empty() and not last_snapshot.has("survival"):
				return "This server does not support Survival waves yet. Update and restart the game server."
			return ""
		await get_tree().process_frame
	if endpoint == DEFAULT_SERVER_URL:
		return "The local server did not start the solo match. Pull the latest branch and restart Node."
	return "The server at %s did not start the solo match. It may need an update." % endpoint


func request_side_and_wait(
	side_name: String,
	timeout_sec: float = DEFAULT_SIDE_REQUEST_TIMEOUT_SEC,
) -> bool:
	if not _connected:
		return false

	_side_request_pending = true
	_side_request_resolved = false
	_side_request_success = false
	GameLog.log_system("[NetworkClient] Requested side: %s" % side_name)
	send_json({"type": "request_side", "side": side_name.to_upper()})

	var deadline_msec := Time.get_ticks_msec() + int(timeout_sec * 1000.0)
	while Time.get_ticks_msec() < deadline_msec:
		await get_tree().process_frame
		if _side_request_resolved:
			return _side_request_success

	_side_request_pending = false
	GameLog.log_system("[NetworkClient] Side request timed out for %s." % side_name)
	return false


func is_connected_to_server() -> bool:
	return _connected


func get_multiplayer_status_lines() -> PackedStringArray:
	var lines := PackedStringArray()
	lines.append("Mode: LOCAL_MULTIPLAYER")
	if _reconnecting:
		lines.append("Reconnecting... (%d/%d)" % [_reconnect_attempts, MAX_RECONNECT_ATTEMPTS])
	else:
		lines.append("Connected: %s" % ("Yes" if _connected else "No"))
	if not match_id.is_empty():
		lines.append("Match: %s" % match_id)
	if PlayerSides.has_assignment():
		lines.append("Assigned Side: %s" % PlayerSides.display_side_name())
	return lines


func wait_for_snapshot(timeout_sec: float = DEFAULT_SNAPSHOT_TIMEOUT_SEC) -> Dictionary:
	if not last_snapshot.is_empty():
		return last_snapshot
	var deadline_msec := Time.get_ticks_msec() + int(timeout_sec * 1000.0)
	while Time.get_ticks_msec() < deadline_msec:
		await get_tree().process_frame
		if not last_snapshot.is_empty():
			return last_snapshot
	return {}


func submit_move_and_wait(
	cmd: MoveCommandClass,
	timeout_sec: float = DEFAULT_MOVE_TIMEOUT_SEC,
) -> ActionResultClass:
	if not _connected or cmd == null:
		return ActionResultClass.fail("Not connected to the match server.")
	var request_id := _begin_command_wait()
	send_json({
		"type": "move_command",
		"matchId": match_id,
		"requestId": request_id,
		"teamId": cmd.team_id,
		"soldierId": cmd.soldier_id,
		"targetCell": {"x": cmd.target_cell.x, "y": cmd.target_cell.y},
		"scope": int(cmd.scope),
		"movementMode": cmd.movement_mode,
	})
	return await _wait_for_command_result(timeout_sec, "Move", request_id)


func submit_face_and_wait(
	cmd: FaceCommandClass,
	timeout_sec: float = DEFAULT_MOVE_TIMEOUT_SEC,
) -> ActionResultClass:
	if not _connected or cmd == null:
		return ActionResultClass.fail("Not connected to the match server.")
	var request_id := _begin_command_wait()
	var payload := {
		"type": "face_command",
		"matchId": match_id,
		"requestId": request_id,
		"teamId": cmd.team_id,
		"soldierId": cmd.soldier_id,
		"targetCell": {"x": cmd.target_cell.x, "y": cmd.target_cell.y},
		"scope": int(cmd.scope),
	}
	if cmd.aim_world.x > -90000.0:
		payload["aimWorld"] = {"x": cmd.aim_world.x, "y": cmd.aim_world.y}
	send_json(payload)
	return await _wait_for_command_result(timeout_sec, "Face", request_id)


func submit_position_and_wait(
	cmd: PositionCommandClass,
	timeout_sec: float = DEFAULT_MOVE_TIMEOUT_SEC,
) -> ActionResultClass:
	if not _connected or cmd == null:
		return ActionResultClass.fail("Not connected to the match server.")
	var request_id := _begin_command_wait()
	send_json({
		"type": "position_command",
		"matchId": match_id,
		"requestId": request_id,
		"teamId": cmd.team_id,
		"soldierId": cmd.soldier_id,
		"positionState": cmd.position_state,
	})
	return await _wait_for_command_result(timeout_sec, "Position", request_id)


func submit_fire_control_and_wait(
	cmd: FireControlCommandClass,
	timeout_sec: float = DEFAULT_MOVE_TIMEOUT_SEC,
) -> ActionResultClass:
	if not _connected or cmd == null:
		return ActionResultClass.fail("Not connected to the match server.")
	var request_id := _begin_command_wait()
	send_json({
		"type": "fire_control_command",
		"matchId": match_id,
		"requestId": request_id,
		"teamId": cmd.team_id,
		"soldierId": cmd.soldier_id,
		"fireControlState": cmd.fire_control_state,
	})
	return await _wait_for_command_result(timeout_sec, "FireControl", request_id)


func submit_fire_at_and_wait(
	cmd: FireCommandClass,
	timeout_sec: float = DEFAULT_MOVE_TIMEOUT_SEC,
) -> ActionResultClass:
	if not _connected or cmd == null:
		return ActionResultClass.fail("Not connected to the match server.")
	var request_id := _begin_command_wait()
	var payload := {
		"type": "fire_at_command",
		"matchId": match_id,
		"requestId": request_id,
		"teamId": cmd.team_id,
		"soldierId": cmd.soldier_id,
		"targetTeamId": cmd.target_team_id,
		"targetSoldierId": cmd.target_soldier_id,
		"scope": int(cmd.scope),
	}
	if cmd.target_cell.x > -900:
		payload["targetCell"] = {"x": cmd.target_cell.x, "y": cmd.target_cell.y}
	if cmd.aim_world.x > -90000.0:
		payload["aimWorld"] = {"x": cmd.aim_world.x, "y": cmd.aim_world.y}
	send_json(payload)
	return await _wait_for_command_result(timeout_sec, "FireAt", request_id)


func submit_grenade_and_wait(
	cmd: GrenadeCommandClass,
	timeout_sec: float = DEFAULT_MOVE_TIMEOUT_SEC,
) -> ActionResultClass:
	if not _connected or cmd == null:
		return ActionResultClass.fail("Not connected to the match server.")
	var request_id := _begin_command_wait()
	send_json({
		"type": "grenade_command",
		"matchId": match_id,
		"requestId": request_id,
		"teamId": cmd.team_id,
		"soldierId": cmd.soldier_id,
		"targetCell": {"x": cmd.target_cell.x, "y": cmd.target_cell.y},
	})
	return await _wait_for_command_result(timeout_sec, "Grenade", request_id)


func _begin_command_wait() -> String:
	_request_seq += 1
	var request_id := "%s-%d" % [client_id if not client_id.is_empty() else "client", _request_seq]
	_pending_waits[request_id] = {"resolved": false, "result": null}
	return request_id


func _wait_for_command_result(
	timeout_sec: float,
	label: String,
	request_id: String,
) -> ActionResultClass:
	var deadline_msec := Time.get_ticks_msec() + int(timeout_sec * 1000.0)
	while Time.get_ticks_msec() < deadline_msec:
		await get_tree().process_frame
		if not _pending_waits.has(request_id):
			return ActionResultClass.fail("%s request cancelled." % label)
		var entry: Dictionary = _pending_waits[request_id]
		if bool(entry.get("resolved", false)):
			var result: ActionResultClass = entry.get("result") as ActionResultClass
			_pending_waits.erase(request_id)
			return result if result != null else ActionResultClass.fail("Empty %s result." % label)
	_pending_waits.erase(request_id)
	return ActionResultClass.fail("%s request timed out." % label)


func send_json(data: Dictionary) -> void:
	if _socket.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	_socket.send_text(JSON.stringify(data))


func disconnect_from_server() -> void:
	_reconnecting = false
	_reconnect_attempts = 0
	solo_mode = ""
	_solo_survival_difficulty = ""
	_using_guest = false
	_guest_room_request = ""
	guest_room_code = ""
	guest_room_error = ""
	_solo_rejection = ""
	_reset_socket()
	PlayerSides.clear()
	_emit_status()


func _reset_socket() -> void:
	if _socket.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_socket.close()
	_socket = WebSocketPeer.new()
	_connected = false
	_connecting = false
	_connect_failed = false
	_side_request_pending = false
	_side_request_resolved = false
	_side_request_success = false
	client_id = ""
	match_id = ""
	match_ready_received = false
	welcome_reconnected = false
	last_snapshot.clear()
	_pending_waits.clear()
	set_process(false)


func _process(_delta: float) -> void:
	_socket.poll()
	match _socket.get_ready_state():
		WebSocketPeer.STATE_OPEN:
			if not _connected:
				_on_connected()
			_receive_packets()
		WebSocketPeer.STATE_CLOSING, WebSocketPeer.STATE_CLOSED:
			# Drain any remaining packets before handling disconnect.
			# The server may send a kicked/banned message right before closing.
			_receive_packets()
			if _connected or _connecting:
				_on_disconnected()
			set_process(false)


func _on_connected() -> void:
	_connected = true
	_connecting = false
	if _reconnecting and not is_guest_match():
		GameLog.log_system("[NetworkClient] Reconnected to server.")
		_reconnecting = false
		_reconnect_attempts = 0
	else:
		GameLog.log_system("[NetworkClient] Connected to server.")
	_emit_status()
	_send_hello()


func _on_disconnected() -> void:
	var was_connected := _connected
	var was_connecting := _connecting
	_connected = false
	_connecting = false

	if was_connected and match_ready_received and PlayerSides.has_assignment() and not _reconnecting:
		if not solo_mode.is_empty():
			reconnect_failed.emit()
			return
		GameLog.log_system("[NetworkClient] Disconnected during match — starting reconnect.")
		_start_reconnect_loop()
		return

	if _reconnecting and (was_connecting or (is_guest_match() and was_connected)):
		_reconnect_attempts += 1
		GameLog.log_system("[NetworkClient] Reconnect attempt %d/%d failed." % [_reconnect_attempts, MAX_RECONNECT_ATTEMPTS])
		if _reconnect_attempts >= MAX_RECONNECT_ATTEMPTS or Time.get_ticks_msec() > _reconnect_deadline_msec:
			_abort_reconnect()
		else:
			_schedule_reconnect_retry()
		return

	PlayerSides.clear()
	if was_connected:
		GameLog.log_system("[NetworkClient] Disconnected from server.")
	elif was_connecting:
		_connect_failed = true
		GameLog.log_system(
			"[NetworkClient] Could not reach server at %s — is it running?" % _match_endpoint()
		)
	_emit_status()
	connection_changed.emit(false)


func _send_hello() -> void:
	var hello := {"type": "hello", "clientName": CLIENT_NAME}
	# Dev guests never send the shared Supabase session. Each process has its
	# own temporary id, so two windows on one PC are different players.
	if _using_guest:
		hello["guestToken"] = _guest_token
	elif DevGuestScript.is_enabled():
		hello["clientName"] = DevGuestScript.display_name
		hello["devGuestId"] = DevGuestScript.player_id
	elif SupabaseAuth.is_signed_in and not SupabaseAuth.access_token.is_empty():
		hello["authToken"] = SupabaseAuth.access_token
		if SupabaseAuth.is_admin:
			hello["isAdmin"] = true
		if SupabaseAuth.is_moderator:
			hello["isModerator"] = true
	if not solo_mode.is_empty():
		hello["soloMode"] = solo_mode
		if not _solo_survival_difficulty.is_empty():
			hello["survivalDifficulty"] = _solo_survival_difficulty
		send_json(hello)
		return
	if not _guest_room_request.is_empty():
		hello["guestRoom"] = guest_room_code if _reconnecting else _guest_room_request
		hello["guestReconnect"] = _reconnecting
		send_json(hello)
		return
	if not selected_map_id.is_empty():
		hello["mapId"] = selected_map_id
	if selected_team_size > 1:
		hello["teamSize"] = selected_team_size
	if is_training:
		hello["isTraining"] = true
	if match_length_sec > 0:
		hello["matchLengthSec"] = match_length_sec
	if is_regimental and not SupabaseAuth.regiment_id.is_empty():
		hello["regimentId"] = SupabaseAuth.regiment_id
		hello["isRegimental"] = true
	if not selected_lobby_id.is_empty():
		hello["lobbyId"] = selected_lobby_id
	send_json(hello)
	GameLog.log_system("[NetworkClient] Sent hello to server.")


func _receive_packets() -> void:
	while _socket.get_available_packet_count() > 0:
		var packet := _socket.get_packet()
		var text := packet.get_string_from_utf8()
		var parsed: Variant = _parse_json_object(text)
		if parsed == null:
			GameLog.log_system("[NetworkClient] Message is not valid JSON object.")
			continue
		var message := parsed as Dictionary
		var packet_type := str(message.get("type", ""))
		if _trace_network or not ROUTINE_GAMEPLAY_MESSAGES.has(packet_type) or message.get("success", true) == false:
			GameLog.log_system("[NetworkClient] Received: %s" % text)
		_handle_message(message)


func _parse_json_object(text: String) -> Variant:
	var json := JSON.new()
	if json.parse(text) != OK:
		return null
	if typeof(json.data) != TYPE_DICTIONARY:
		return null
	return json.data


func _handle_message(message: Dictionary) -> void:
	var msg_type: String = str(message.get("type", ""))
	match msg_type:
		"welcome":
			client_id = str(message.get("clientId", ""))
			match_id = str(message.get("matchId", match_id))
			welcome_reconnected = bool(message.get("reconnected", false))
			GameLog.log_system(
				"[NetworkClient] Welcome: %s (clientId=%s matchId=%s)"
				% [str(message.get("message", "")), client_id, match_id]
			)
		"match_snapshot":
			_on_match_snapshot(message)
		"pong":
			GameLog.log_system(
				"[NetworkClient] Pong serverTime=%s" % str(message.get("serverTime", ""))
			)
		"side_assigned":
			if message.has("matchId"):
				match_id = str(message.get("matchId", match_id))
			_on_side_assigned(str(message.get("side", "")))
		"side_denied":
			_on_side_denied(str(message.get("reason", "Side denied")))
		"solo_rejected":
			_solo_rejection = str(message.get("reason", "Could not start solo match."))
			if _using_guest and _solo_rejection.begins_with("Your guest session"):
				_guest_token = ""
				guest_display_name = ""
		"guest_room":
			guest_room_code = str(message.get("code", ""))
		"guest_rejected":
			guest_room_error = str(message.get("reason", "Guest room unavailable."))
			if guest_room_error.begins_with("Your guest session"):
				_guest_token = ""
				guest_display_name = ""
			if _reconnecting:
				_abort_reconnect()
		"match_ready":
			match_ready_received = true
			match_ready.emit()
		"move_result":
			_on_move_result(message)
		"face_result":
			_on_face_result(message)
		"position_result":
			_on_position_result(message)
		"fire_control_result":
			_on_fire_control_result(message)
		"fire_at_result":
			_on_fire_at_result(message)
		"movement_tick":
			movement_tick_received.emit(message)
		"visibility_update":
			visibility_update_received.emit(message)
		"target_sync":
			target_sync_received.emit(message)
		"combat_shots":
			combat_shots_received.emit(message)
		"grenade_thrown", "grenade_result":
			_on_grenade_thrown(message)
		"grenade_explode":
			grenade_explode_received.emit(message)
		"stun_recovered":
			stun_recovered_received.emit(message)
		"survival_reinforcements":
			survival_reinforcements_received.emit(message)
		"scenario_time":
			scenario_time_received.emit(message)
		"vp_update":
			vp_update_received.emit(message)
		"deployment_ended":
			deployment_ended_received.emit()
		"match_starting":
			pass
		"match_ended":
			match_ended_received.emit(message)
			GameLog.log_system(
				"[NetworkClient] Match ended: %s (%s)"
				% [
					str(message.get("winnerMessage", "")),
					str(message.get("endCauseMessage", "")),
				]
			)
		"browser_auth_rejected":
			_on_side_denied(str(message.get("reason", "Sign in again to play.")))
		"banned":
			var reason := str(message.get("reason", "No reason provided"))
			GameLog.log_system("[NetworkClient] Banned from server: %s" % reason)
			banned_from_server.emit(reason)
		"kick_result":
			var success: bool = bool(message.get("success", false))
			var reason := str(message.get("reason", ""))
			kick_result_received.emit(success, reason)
		"dev_guest_rejected":
			GameLog.log_system("[NetworkClient] Dev guest rejected: %s" % str(message.get("reason", "")))
			disconnect_from_server()
		"kicked":
			var reason := str(message.get("reason", "Kicked by admin"))
			GameLog.log_system("[NetworkClient] Kicked from server: %s" % reason)
			kicked_from_server.emit(reason)
		"player_disconnected":
			var disc_side := str(message.get("side", ""))
			var window_sec := int(message.get("reconnectWindowSec", 90))
			GameLog.log_system("[NetworkClient] Opponent (%s) disconnected. Reconnect window: %ds." % [disc_side, window_sec])
			player_disconnected_received.emit(disc_side, window_sec)
		"player_reconnected":
			var recon_side := str(message.get("side", ""))
			GameLog.log_system("[NetworkClient] Opponent (%s) reconnected." % recon_side)
			player_reconnected_received.emit(recon_side)
		"leave_confirmed":
			GameLog.log_system("[NetworkClient] Leave confirmed by server.")
		_:
			GameLog.log_system("[NetworkClient] Unhandled message type: %s" % msg_type)


func _on_side_assigned(side_name: String) -> void:
	PlayerSides.assign_from_side_name(side_name)
	GameLog.log_system("[NetworkClient] Side assigned: %s" % side_name)
	_side_request_pending = false
	_side_request_resolved = true
	_side_request_success = true
	side_assigned.emit(side_name)
	_emit_status()


func _on_side_denied(reason: String) -> void:
	GameLog.log_system("[NetworkClient] Side denied: %s" % reason)
	_side_request_pending = false
	_side_request_resolved = true
	_side_request_success = false
	side_denied.emit(reason)
	_emit_status()


func _on_match_snapshot(snapshot: Dictionary) -> void:
	last_snapshot = snapshot.duplicate(true)
	if snapshot.has("matchId"):
		match_id = str(snapshot.get("matchId", match_id))
	GameLog.log_system(
		"[NetworkClient] Match snapshot matchId=%s mapId=%s tickId=%s simMsec=%s soldiers=%d"
		% [
			str(snapshot.get("matchId", "")),
			str(snapshot.get("mapId", "")),
			str(snapshot.get("tickId", snapshot.get("tick_id", "?"))),
			str(snapshot.get("simMsec", snapshot.get("sim_msec", "?"))),
			(snapshot.get("soldiers", []) as Array).size() if snapshot.get("soldiers", []) is Array else 0,
		]
	)
	match_snapshot_received.emit(last_snapshot)
	if _reconnecting and is_guest_match() and welcome_reconnected:
		_reconnecting = false
		_reconnect_attempts = 0
		guest_match_resumed.emit(last_snapshot)
		_emit_status()


func _on_move_result(payload: Dictionary) -> void:
	var request_id := str(payload.get("requestId", payload.get("request_id", "")))
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	var waiting := _is_waiting_for(request_id)
	_resolve_command_wait(request_id, result)
	## Issuer applies after wait; the other window applies from this signal.
	if not waiting:
		move_result_received.emit(result, request_id)


func _on_face_result(payload: Dictionary) -> void:
	var request_id := str(payload.get("requestId", payload.get("request_id", "")))
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	result.refresh_views = result.success
	var waiting := _is_waiting_for(request_id)
	_resolve_command_wait(request_id, result)
	if not waiting:
		face_result_received.emit(result, request_id)


func _on_position_result(payload: Dictionary) -> void:
	var request_id := str(payload.get("requestId", payload.get("request_id", "")))
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	result.refresh_views = result.success
	var waiting := _is_waiting_for(request_id)
	_resolve_command_wait(request_id, result)
	if not waiting:
		position_result_received.emit(result, request_id)


func _on_fire_control_result(payload: Dictionary) -> void:
	var request_id := str(payload.get("requestId", payload.get("request_id", "")))
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	result.refresh_views = result.success
	result.sync_fire_at_ui = bool(payload.get("syncFireAtUi", payload.get("sync_fire_at_ui", false)))
	var waiting := _is_waiting_for(request_id)
	_resolve_command_wait(request_id, result)
	if not waiting:
		fire_control_result_received.emit(result, request_id)


func _on_fire_at_result(payload: Dictionary) -> void:
	var request_id := str(payload.get("requestId", payload.get("request_id", "")))
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	result.refresh_views = result.success
	result.sync_fire_at_ui = bool(payload.get("syncFireAtUi", payload.get("sync_fire_at_ui", result.success)))
	var waiting := _is_waiting_for(request_id)
	_resolve_command_wait(request_id, result)
	if not waiting:
		fire_at_result_received.emit(result, request_id)


func _is_waiting_for(request_id: String) -> bool:
	if request_id.is_empty() or not _pending_waits.has(request_id):
		return false
	return not bool((_pending_waits[request_id] as Dictionary).get("resolved", false))


func _resolve_command_wait(request_id: String, result: ActionResultClass) -> void:
	if request_id.is_empty() or not _pending_waits.has(request_id):
		return
	var entry: Dictionary = _pending_waits[request_id]
	entry["resolved"] = true
	entry["result"] = result


func _on_grenade_thrown(payload: Dictionary) -> void:
	var request_id := str(payload.get("requestId", payload.get("request_id", "")))
	var result: ActionResultClass = ActionResultClass.new()
	result.success = bool(payload.get("success", false))
	result.status_message = str(payload.get("statusMessage", payload.get("status_message", "")))
	result.refresh_views = result.success
	if result.success:
		var order: Dictionary = payload.duplicate()
		order["team_id"] = int(payload.get("throwerTeamId", payload.get("thrower_team_id", -1)))
		order["soldier_id"] = int(payload.get("throwerId", payload.get("thrower_id", -1)))
		result.throw_orders.append(order)
		## Apply facing and halt if present.
		var facing: Vector2i = AuthoritativeSyncClass._cell(payload.get("facing", {}))
		if facing != Vector2i.ZERO:
			result.face_updates.append({
				"team_id": int(payload.get("throwerTeamId", payload.get("thrower_team_id", -1))),
				"soldier_id": int(payload.get("throwerId", payload.get("thrower_id", -1))),
				"facing": facing,
			})
		if payload.has("movementHalt") or payload.has("movement_halt"):
			var halt_cell := AuthoritativeSyncClass._cell(
				payload.get("movementHalt", payload.get("movement_halt", {}))
			)
			result.movement_halts.append({
				"team_id": order.team_id,
				"soldier_id": order.soldier_id,
				"snap_cell": halt_cell,
			})
	var waiting := _is_waiting_for(request_id)
	_resolve_command_wait(request_id, result)
	## Apply accepted throws immediately in packet order, including our own.
	## A subsequent explosion can arrive before an awaiting UI coroutine resumes.
	if result.success or not waiting:
		grenade_thrown_received.emit(result)


func send_client_ready() -> void:
	if not _connected:
		return
	send_json({"type": "client_ready"})
	GameLog.log_system("[NetworkClient] Sent client_ready to server.")


func send_survival_retreat() -> void:
	send_json({"type": "survival_retreat", "matchId": match_id})


func send_leave_match() -> void:
	## Leaving forfeits the slot - never offer Rejoin for it, even if we exit before match_ended.
	RejoinStoreClass.clear()
	if not _connected:
		return
	send_json({"type": "leave_match"})
	GameLog.log_system("[NetworkClient] Sent leave_match to server.")


func is_reconnecting() -> bool:
	return _reconnecting


func _start_reconnect_loop() -> void:
	_reconnecting = true
	_reconnect_attempts = 0
	_reconnect_deadline_msec = Time.get_ticks_msec() + int(CLIENT_RECONNECT_WINDOW_SEC * 1000.0)
	reconnect_started.emit()
	_emit_status()
	_schedule_reconnect_retry()


func _schedule_reconnect_retry() -> void:
	_socket = WebSocketPeer.new()
	_connect_failed = false
	get_tree().create_timer(RECONNECT_INTERVAL_SEC).timeout.connect(_attempt_reconnect)


func _attempt_reconnect() -> void:
	if not _reconnecting:
		return
	if Time.get_ticks_msec() > _reconnect_deadline_msec:
		_abort_reconnect()
		return
	GameLog.log_system("[NetworkClient] Reconnect attempt %d..." % (_reconnect_attempts + 1))
	_connecting = true
	var tls_opts: TLSOptions = null
	var endpoint := _match_endpoint()
	if endpoint.begins_with("wss://"):
		tls_opts = TLSOptions.client()
	var err := _socket.connect_to_url(endpoint, tls_opts)
	if err != OK:
		_connecting = false
		_reconnect_attempts += 1
		if _reconnect_attempts >= MAX_RECONNECT_ATTEMPTS:
			_abort_reconnect()
		else:
			_schedule_reconnect_retry()
		return
	set_process(true)


func _abort_reconnect() -> void:
	GameLog.log_system("[NetworkClient] Reconnect failed — giving up.")
	_reconnecting = false
	_reconnect_attempts = 0
	PlayerSides.clear()
	_reset_socket()
	_emit_status()
	connection_changed.emit(false)
	reconnect_failed.emit()


func _emit_status() -> void:
	status_changed.emit("")
	if _connected:
		connection_changed.emit(true)
