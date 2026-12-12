extends SceneTree


func _initialize() -> void:
	call_deferred("_run")


func _check(ok: bool, message: String) -> bool:
	if not ok:
		push_error(message)
		quit(1)
	return ok


func _run() -> void:
	if not _check(change_scene_to_file("res://scenes/mode_select.tscn") == OK, "Main menu must load"):
		return
	await process_frame
	await process_frame
	var menu := current_scene
	var legacy := OS.get_cmdline_user_args().has("--legacy-offline") and OS.has_feature("editor")
	for name in ["SinglePlayerButton", "SurvivalModeButton", "OfflineQuickButton", "OfflineQuickAiButton"]:
		var button := menu.find_child(name, true, false) as Button
		if not _check(button != null and button.visible == legacy, "Incorrect legacy visibility: " + name):
			return
	var tutorial := menu.find_child("TutorialButton", true, false) as Button
	var multiplayer := menu.find_child("MultiplayerButton", true, false) as Button
	if not _check(tutorial != null and tutorial.is_visible_in_tree(), "Tutorial must remain visible"):
		return
	if not _check(multiplayer != null and multiplayer.is_visible_in_tree(), "Multiplayer must remain visible"):
		return
	var buttons: Array = menu.get("_solo_buttons")
	if not _check(buttons.size() == 2 and buttons[0].is_visible_in_tree() and buttons[1].is_visible_in_tree(),
		"Both online modes must be visible in the menu"):
		return
	var selected := -1
	if OS.get_cmdline_user_args().has("--test-survival"):
		selected = 0
	elif OS.get_cmdline_user_args().has("--test-ai"):
		selected = 1
	if selected >= 0:
		buttons[selected].pressed.emit()
		var choice: AcceptDialog
		for node in menu.get_children():
			if node is AcceptDialog and node.title == buttons[selected].text:
				choice = node
				break
		if not _check(choice != null, "The signed-out mode button must offer guest access"):
			return
		choice.custom_action.emit("guest")
		await process_frame
		if selected == 0:
			var picker: AcceptDialog
			for node in menu.get_children():
				if node is AcceptDialog and node.title == "Survival Difficulty":
					picker = node
					break
			if not _check(picker != null, "Survival must show the legacy difficulty picker"):
				return
			var atown: Button
			for b in picker.find_children("*", "Button", true, false):
				if b.text.begins_with("A-town"):
					atown = b
					break
			if not _check(atown != null and "15 seconds" in atown.text, "The original A-town option is missing"):
				return
			atown.pressed.emit()
		var deadline := Time.get_ticks_msec() + 15000
		while Time.get_ticks_msec() < deadline:
			if current_scene != null and current_scene.scene_file_path == "res://scenes/main.tscn":
				var net := root.get_node("NetworkClient")
				var expected := "ff_farm_survival" if selected == 0 else "ff_farm"
				if not _check(net.is_guest_match() and net.last_snapshot.get("mapId") == expected,
					"The guest selection must launch the requested server map"):
					return
				if selected == 0:
					if not _check(int(net.last_snapshot.get("survival", {}).get("nextDeploySec", -1)) == 15,
						"The server must receive the A-town selection"):
						return
					var match_scene := current_scene
					var wave_deadline := Time.get_ticks_msec() + 35000
					while Time.get_ticks_msec() < wave_deadline and match_scene.get("_soldier_views").size() != 12:
						await create_timer(0.2).timeout
					if not _check(match_scene.get("_soldier_views").size() == 12, "Wave two needs four new soldier views"):
						return
					await create_timer(0.6).timeout
					if not _check(int(match_scene.get("_online_survival_stats").get("enemyFireteams", 0)) == 2,
						"The HUD must reflect both live fireteams"):
						return
					net.send_survival_retreat()
					await create_timer(4.0).timeout
					var debrief: AcceptDialog = match_scene.get("_mission_debrief_dialog")
					if not _check(debrief != null and debrief.visible and match_scene.get("_online_survival_wave") == 2,
						"Retreat must show the wave-two debrief"):
						return
				net.send_leave_match()
				break
			await process_frame
		if not _check(current_scene != null and current_scene.scene_file_path == "res://scenes/main.tscn",
			"Timed out waiting for online gameplay"):
			return
	print("Online-default menu passed (legacy=%s, mode=%d)." % [legacy, selected])
	quit()
