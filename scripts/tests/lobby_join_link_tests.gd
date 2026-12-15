extends SceneTree

const JoinLink := preload("res://scripts/network/lobby_join_link.gd")
const ID := "01234567-89ab-4def-8123-456789abcdef"


func _initialize() -> void:
	var tests := [
		JoinLink.parse_uri("chainrevival://join/" + ID) == ID,
		JoinLink.parse_uri("chainrevival://join/" + ID.to_upper()) == ID,
		JoinLink.parse_uri("https://example.invalid/" + ID).is_empty(),
		JoinLink.parse_uri("chainrevival://join/" + ID + "?server=other").is_empty(),
		JoinLink.parse_uri("chainrevival://join/" + ID + "#ref").is_empty(),
		JoinLink.parse_uri("chainrevival://join/" + ID + "/").is_empty(),
		JoinLink.parse_uri("chainrevival://join/" + ID.replace("-", "/")).is_empty(),
		JoinLink.parse_uri("chainrevival://join/z" + ID.substr(1)).is_empty(),
		JoinLink.is_joinable_public_response({"game": {"id": ID, "status": "waiting", "joinable": true}}, ID),
		not JoinLink.is_joinable_public_response({"game": {"id": ID, "status": "waiting", "joinable": "true"}}, ID),
		not JoinLink.is_joinable_public_response({"game": {"id": ID, "status": "in_progress", "joinable": true}}, ID),
		not JoinLink.is_joinable_public_response({"game": {"id": ID, "status": "waiting", "joinable": false}}, ID),
		not JoinLink.is_joinable_public_response({"game": {"id": "different", "status": "waiting", "joinable": true}}, ID),
		not JoinLink.is_joinable_public_response([], ID),
		JoinLink.registration_contents("C:/My Games/ChainRevival.exe", true).contains(
			'\\"C:\\\\My Games\\\\ChainRevival.exe\\" -- \\"%1\\"'
		),
		JoinLink.registration_contents('C:/invalid".exe', true).is_empty(),
		JoinLink.registration_contents("", false).contains("[-" + JoinLink.REG_KEY + "]"),
	]
	for i in range(tests.size()):
		if not tests[i]:
			push_error("Lobby join link test %d failed" % (i + 1))
			quit(1)
			return
	print("Passed %d lobby join link checks" % tests.size())
	quit()
