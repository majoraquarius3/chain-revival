extends SceneTree

var _failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _check(condition: bool, message: String) -> void:
	if not condition:
		_failures += 1
		push_error(message)


func _run() -> void:
	var squad: Node = load("res://scenes/ui/squad_command_row.tscn").instantiate()
	var soldier: Node = load("res://scenes/ui/soldier_command_row.tscn").instantiate()
	root.add_child(squad)
	root.add_child(soldier)
	soldier.set_grenade_count(5)
	var squad_button := squad.find_child("GrenadeButton", true, false) as Button
	var soldier_button := soldier.find_child("GrenadeButton", true, false) as Button
	_check(squad_button != null and soldier_button != null, "Both grenade buttons need to load.")
	if squad_button != null and soldier_button != null:
		var icon := squad_button.icon
		_check(icon != null and icon == soldier_button.icon, "Both rows must share the recovered icon.")
		if icon != null:
			var picture := icon.get_image()
			_check(picture.get_size() == Vector2i(21, 19), "Keep the original silhouette crop.")
			_check(picture.get_pixel(0, 0).a < 0.1, "Remove the surrounding button surface.")
			_check(picture.get_used_rect().size.x >= 15 and picture.get_used_rect().size.y >= 14,
				"Don't clip the outline or silently fall back to a blank texture.")
		for button in [squad_button, soldier_button]:
			_check(not button.expand_icon and button.get_theme_constant("icon_max_width") == 16,
				"Don't stretch the icon with the toolbar.")
		_check(soldier_button.text == "5", "Keep the live grenade count separate from the icon.")
	print("Toolbar grenade icon: %d failures" % _failures)
	quit(1 if _failures else 0)
