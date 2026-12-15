extends Node

const Briefing := preload("res://scripts/ui/objective_briefing.gd")


func _ready() -> void:
	call_deferred("_run")


func _run() -> void:
	var state := GameState.new(GameSession.new([Vector2i(1, 1)], [Vector2i(2, 2)]), MapLoader.load_ff_farm())
	var usa := Briefing.describe(state)
	assert("The Farmhouse: 128" in usa and "South Field: 96" in usa and "max points" in usa)
	state.local_player_id = 2
	var germany := Briefing.describe(state)
	assert("The Farmhouse: 96" in germany and "South Field: 128" in germany)
	state.survival_mode = true
	assert(Briefing.describe(state).is_empty())
	state.survival_mode = false
	state.tutorial_mode = true
	assert(Briefing.describe(state).is_empty())
	state.tutorial_mode = false
	GameModeManager.set_mode(GameMode.LOCAL_MULTIPLAYER)
	NetworkClient.solo_mode = "survival"
	assert(Briefing.describe(state).is_empty())
	NetworkClient.solo_mode = "bot_1v1"
	assert(Briefing.describe(state) == germany)
	for scene in ["command_dialog", "assign_weapons_dialog"]:
		var dialog = load("res://scenes/ui/%s.tscn" % scene).instantiate()
		add_child(dialog)
		dialog.bind_game_state(state)
		var pressed := false
		for button in dialog.find_children("*", "Button", true, false):
			if button.text == "View Briefing":
				button.pressed.emit()
				pressed = true
		assert(pressed)
		assert(dialog._status_label.text == germany)
		dialog.free()
	state.map_data.victory_points.clear()
	assert(Briefing.describe(state).is_empty())
	print("Objective briefing smoke passed")
	get_tree().quit()
