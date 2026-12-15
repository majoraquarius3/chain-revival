extends Node
## Lobby client for Chain Revival online matchmaking.
##
## Uses Supabase PostgREST API to create, list, join, and manage lobbies.
## NOT an autoload; instantiate it where needed and add_child it.

signal lobbies_listed(lobbies: Array)
signal lobby_created(lobby: Dictionary)
signal lobby_joined(lobby: Dictionary)
signal lobby_deleted()
signal lobby_error(msg: String)
signal chat_messages_received(messages: Array)
signal player_profile_fetched(profile: Dictionary)
signal presence_listed(players: Array)
signal members_listed(members: Array)

var _http_list: HTTPRequest
var _http_create: HTTPRequest
var _http_join: HTTPRequest
var _http_delete: HTTPRequest
var _http_update: HTTPRequest
var _http_cleanup: HTTPRequest
var _http_chat_send: HTTPRequest
var _http_chat_fetch: HTTPRequest
var _http_profile: HTTPRequest
var _http_presence_touch: HTTPRequest
var _http_presence_leave: HTTPRequest
var _http_presence_list: HTTPRequest
var _http_members_list: HTTPRequest
var _http_member_leave: HTTPRequest
var _roster_unavailable := false

## Stashed create args while we clean up old lobbies first.
var _pending_match_name: String = ""
var _pending_server_url: String = ""
var _pending_map_id: String = "ff_farm"
var _pending_team_size: int = 1
var _pending_room_number: int = 0
var _pending_match_length_sec: int = 900
var _pending_host_regiment_id: String = ""


func _ready() -> void:
	_http_list = _make_http("_on_list_response")
	_http_create = _make_http("_on_create_response")
	_http_join = _make_http("_on_join_response")
	_http_delete = _make_http("_on_delete_response")
	_http_update = _make_http("_on_update_response")
	_http_cleanup = _make_http("_on_cleanup_response")
	_http_chat_send = _make_http("_on_chat_send_response")
	_http_chat_fetch = _make_http("_on_chat_fetch_response")
	_http_profile = _make_http("_on_profile_response")
	_http_presence_touch = _make_http("_on_presence_touch_response")
	_http_presence_leave = _make_http("_on_presence_leave_response")
	_http_presence_list = _make_http("_on_presence_list_response")
	_http_members_list = _make_http("_on_members_list_response")
	_http_member_leave = _make_http("_on_member_leave_response")


# ─────────────────────────────────────────────────────────────────────────
# Public API
# ─────────────────────────────────────────────────────────────────────────

## List lobbies: only active (waiting/in_progress) ones.
func list_lobbies() -> void:
	if not _check_auth():
		return
	var url := "%s/rest/v1/lobbies?or=(status.eq.waiting,status.eq.in_progress)&order=room_number.asc.nullslast" % SupabaseAuth.SUPABASE_URL
	var err := _http_list.request(url, _bearer_headers(), HTTPClient.METHOD_GET)
	if err != OK and err != ERR_BUSY:
		lobby_error.emit("Could not start the room list request: %s" % error_string(err))


## Create a new lobby. First deletes any existing lobbies by this host.
func create_lobby(match_name: String, server_url: String = "", map_id: String = "ff_farm", team_size: int = 1, room_number: int = 0, match_length_sec: int = 900, host_regiment_id: String = "") -> void:
	if not _check_auth():
		return
	_pending_match_name = match_name
	_pending_server_url = server_url
	_pending_map_id = map_id
	_pending_team_size = team_size
	_pending_room_number = room_number
	_pending_match_length_sec = match_length_sec
	_pending_host_regiment_id = host_regiment_id
	# Delete any stale lobbies by this host first.
	var url := "%s/rest/v1/lobbies?host_id=eq.%s" % [SupabaseAuth.SUPABASE_URL, SupabaseAuth.user_id]
	_http_cleanup.request(url, _bearer_headers(), HTTPClient.METHOD_DELETE)


## Join an existing lobby via atomic RPC (increments players, sets in_progress when full).
func join_lobby(lobby_id: String) -> void:
	if not _check_auth():
		return
	var body := JSON.stringify({"p_lobby_id": lobby_id})
	var headers := _bearer_headers()
	var url := "%s/rest/v1/rpc/join_lobby" % SupabaseAuth.SUPABASE_URL
	var err := _http_join.request(url, headers, HTTPClient.METHOD_POST, body)
	if err != OK:
		lobby_error.emit("Could not start the lobby join request: %s" % error_string(err))


## Update lobby status (e.g. 'finished').
func update_lobby_status(lobby_id: String, new_status: String) -> void:
	if not _check_auth():
		return
	var body := JSON.stringify({"status": new_status})
	var headers := _bearer_headers_prefer_return()
	var url := "%s/rest/v1/lobbies?id=eq.%s" % [SupabaseAuth.SUPABASE_URL, lobby_id]
	_http_update.request(url, headers, HTTPClient.METHOD_PATCH, body)


## Delete a lobby (host only, enforced by RLS).
func delete_lobby(lobby_id: String) -> void:
	if not _check_auth():
		return
	var url := "%s/rest/v1/lobbies?id=eq.%s" % [SupabaseAuth.SUPABASE_URL, lobby_id]
	_http_delete.request(url, _bearer_headers(), HTTPClient.METHOD_DELETE)


## Send a chat message to the global lobby chat.
func send_chat_message(msg: String) -> void:
	if not _check_auth():
		return
	var body := JSON.stringify({
		"user_id": SupabaseAuth.user_id,
		"display_name": SupabaseAuth.display_name,
		"message": msg,
	})
	var url := "%s/rest/v1/chat_messages" % SupabaseAuth.SUPABASE_URL
	_http_chat_send.request(url, _bearer_headers(), HTTPClient.METHOD_POST, body)


## Fetch a player's profile by user ID (for the player card sidebar).
func fetch_player_profile(user_id: String) -> void:
	if not _check_auth():
		return
	var url := "%s/rest/v1/player_profiles?id=eq.%s&select=id,display_name,rank,prestige_points,games_played,games_won,total_kills,regiment_id,regiments(name,tag)" % [SupabaseAuth.SUPABASE_URL, user_id]
	_http_profile.request(url, _bearer_headers(), HTTPClient.METHOD_GET)


## Heartbeat for the signed-in account. The database keeps one row per user.
func touch_presence() -> void:
	if _roster_unavailable or not _check_auth_quiet():
		return
	var url := "%s/rest/v1/rpc/touch_lobby_presence" % SupabaseAuth.SUPABASE_URL
	_http_presence_touch.request(url, _bearer_headers(), HTTPClient.METHOD_POST, "{}")


func leave_presence() -> void:
	if _roster_unavailable or not _check_auth_quiet():
		return
	var url := "%s/rest/v1/rpc/leave_lobby_presence" % SupabaseAuth.SUPABASE_URL
	_http_presence_leave.request(url, _bearer_headers(), HTTPClient.METHOD_POST, "{}")


func list_presence() -> void:
	if _roster_unavailable or not _check_auth_quiet():
		return
	var url := "%s/rest/v1/lobby_presence?select=user_id,display_name,last_seen,connected&order=display_name.asc" % SupabaseAuth.SUPABASE_URL
	_http_presence_list.request(url, _bearer_headers(), HTTPClient.METHOD_GET)


func list_members() -> void:
	if _roster_unavailable or not _check_auth_quiet():
		return
	var url := "%s/rest/v1/lobby_members?select=lobby_id,user_id,display_name,side,connected&order=display_name.asc" % SupabaseAuth.SUPABASE_URL
	_http_members_list.request(url, _bearer_headers(), HTTPClient.METHOD_GET)


## Leave a waiting room. The database removes the membership and frees the seat.
func leave_lobby(lobby_id: String) -> void:
	if not _check_auth():
		return
	var url := "%s/rest/v1/rpc/leave_lobby" % SupabaseAuth.SUPABASE_URL
	_http_member_leave.request(url, _bearer_headers(), HTTPClient.METHOD_POST, JSON.stringify({"p_lobby_id": lobby_id}))


## Fetch the last 50 chat messages. The UI deduplicates by ID.
func fetch_chat_messages(_since_iso: String = "") -> void:
	if not _check_auth():
		return
	var url := "%s/rest/v1/chat_messages?order=created_at.asc&limit=50" % SupabaseAuth.SUPABASE_URL
	_http_chat_fetch.request(url, _bearer_headers(), HTTPClient.METHOD_GET)


# ─────────────────────────────────────────────────────────────────────────
# Response handlers
# ─────────────────────────────────────────────────────────────────────────

func _on_list_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS:
		lobby_error.emit("Could not read the room list (network error %d, HTTP %d). Try Refresh." % [result, response_code])
		return
	if response_code != 200:
		lobby_error.emit("Failed to fetch lobbies (HTTP %d)" % response_code)
		return
	var parsed: Variant = JSON.parse_string(body.get_string_from_utf8())
	if not parsed is Array:
		lobby_error.emit("The server returned an invalid room list. Try Refresh.")
		return
	lobbies_listed.emit(parsed)


func _on_create_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or (response_code != 200 and response_code != 201):
		lobby_error.emit("Failed to create lobby (HTTP %d)" % response_code)
		return
	var parsed := _parse_body_array(body)
	if parsed.size() > 0:
		lobby_created.emit(parsed[0])
	else:
		lobby_error.emit("Lobby created but no data returned")


func _on_join_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or response_code != 200:
		lobby_error.emit("Failed to join lobby (HTTP %d)" % response_code)
		return
	var parsed := _parse_body_array(body)
	if parsed.size() > 0:
		lobby_joined.emit(parsed[0])
	else:
		lobby_error.emit("Lobby may have been taken or removed")


func _on_delete_response(result: int, response_code: int, _headers: PackedStringArray, _body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or (response_code != 200 and response_code != 204):
		lobby_error.emit("Failed to delete lobby (HTTP %d)" % response_code)
		return
	lobby_deleted.emit()


const RANK_LABELS := ["PVT", "PFC", "CPL", "SGT", "SSG", "SFC", "MSG", "2LT", "1LT", "CPT"]

func _on_cleanup_response(_result: int, _response_code: int, _headers: PackedStringArray, _body: PackedByteArray) -> void:
	# Old lobbies cleaned up (or none existed). Now create the new one.
	var rank_idx: int = clampi(SupabaseAuth.rank, 0, RANK_LABELS.size() - 1)
	var tag_prefix := "[%s] " % SupabaseAuth.regiment_tag if SupabaseAuth.regiment_tag != "" else ""
	var ranked_name := "%s%s %s" % [tag_prefix, RANK_LABELS[rank_idx], SupabaseAuth.display_name]
	var payload := {
		"host_id": SupabaseAuth.user_id,
		"host_display_name": ranked_name,
		"match_name": _pending_match_name,
		"status": "waiting",
		"current_players": 1,
		"team_size": _pending_team_size,
		"max_players": _pending_team_size * 2,
	}
	if not _pending_server_url.is_empty():
		payload["server_url"] = _pending_server_url
	if not _pending_map_id.is_empty():
		payload["map_id"] = _pending_map_id
	if _pending_room_number > 0:
		payload["room_number"] = _pending_room_number
	if _pending_match_length_sec > 0 and _pending_match_length_sec != 900:
		payload["match_length_sec"] = _pending_match_length_sec
	if not _pending_host_regiment_id.is_empty():
		payload["host_regiment_id"] = _pending_host_regiment_id
	var body := JSON.stringify(payload)
	var headers := _bearer_headers_prefer_return()
	var url := "%s/rest/v1/lobbies" % SupabaseAuth.SUPABASE_URL
	_http_create.request(url, headers, HTTPClient.METHOD_POST, body)


func _on_update_response(_result: int, _response_code: int, _headers: PackedStringArray, _body: PackedByteArray) -> void:
	pass


func _on_profile_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or response_code != 200:
		return
	var parsed := _parse_body_array(body)
	if parsed.size() > 0:
		player_profile_fetched.emit(parsed[0])


func _on_chat_send_response(_result: int, _response_code: int, _headers: PackedStringArray, _body: PackedByteArray) -> void:
	pass


func _on_presence_touch_response(result: int, response_code: int, _headers: PackedStringArray, _body: PackedByteArray) -> void:
	_note_roster_response("presence heartbeat", result, response_code)


func _on_presence_leave_response(result: int, response_code: int, _headers: PackedStringArray, _body: PackedByteArray) -> void:
	_note_roster_response("presence leave", result, response_code)


func _on_presence_list_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if not _note_roster_response("presence list", result, response_code):
		return
	presence_listed.emit(_parse_body_array(body))


func _on_members_list_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if not _note_roster_response("member list", result, response_code):
		return
	members_listed.emit(_parse_body_array(body))


func _on_member_leave_response(result: int, response_code: int, _headers: PackedStringArray, _body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or (response_code != 200 and response_code != 204):
		lobby_error.emit("Failed to leave lobby (HTTP %d)" % response_code)
		return
	lobby_deleted.emit()


func _note_roster_response(action: String, result: int, response_code: int) -> bool:
	if result == HTTPRequest.RESULT_SUCCESS and (response_code == 200 or response_code == 204):
		return true
	if response_code == 404:
		if not _roster_unavailable:
			_roster_unavailable = true
			GameLog.log_system("[Lobby] Roster tables are not available yet. Run server/sql/034_lobby_roster.sql.")
		return false
	GameLog.log_system("[Lobby] %s failed (result %s, HTTP %d)" % [action, result, response_code])
	return false


func _check_auth_quiet() -> bool:
	return SupabaseAuth.is_signed_in


func _on_chat_fetch_response(result: int, response_code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS or response_code != 200:
		return
	var parsed := _parse_body_array(body)
	chat_messages_received.emit(parsed)


# ─────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────

func _check_auth() -> bool:
	if not SupabaseAuth.is_signed_in:
		lobby_error.emit("Not signed in")
		return false
	return true


func _bearer_headers() -> PackedStringArray:
	return PackedStringArray([
		"Content-Type: application/json",
		"apikey: %s" % SupabaseAuth.SUPABASE_ANON_KEY,
		"Authorization: Bearer %s" % SupabaseAuth.access_token,
	])


func _bearer_headers_prefer_return() -> PackedStringArray:
	return PackedStringArray([
		"Content-Type: application/json",
		"apikey: %s" % SupabaseAuth.SUPABASE_ANON_KEY,
		"Authorization: Bearer %s" % SupabaseAuth.access_token,
		"Prefer: return=representation",
	])


func _make_http(callback: String) -> HTTPRequest:
	var req := SupabaseAuth.new_rest_request()
	req.request_completed.connect(Callable(self, callback))
	add_child(req)
	return req


func _parse_body_array(body: PackedByteArray) -> Array:
	var text := body.get_string_from_utf8()
	if text.is_empty():
		return []
	var json := JSON.new()
	var err := json.parse(text)
	if err != OK:
		return []
	var data = json.data
	if data is Array:
		return data
	if data is Dictionary:
		return [data]
	return []
