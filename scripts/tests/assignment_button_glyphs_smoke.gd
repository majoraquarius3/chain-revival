extends SceneTree

var _failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _check(condition: bool, message: String) -> void:
	if not condition:
		_failures += 1
		push_error(message)


func _run() -> void:
	var dialog: Window = load("res://scenes/ui/assign_weapons_dialog.tscn").instantiate()
	root.add_child(dialog)
	for entry in [
		["_assign_button", "Assign to >"],
		["_return_button", "Return <"],
		["_add_ammo_button", "Add Ammo >"],
	]:
		var button := dialog.get(entry[0]) as Button
		_check(button != null, "Assignment dialog button missing: %s" % entry[0])
		if button == null:
			continue
		_check(button.text == entry[1], "Keep the readable direction marker.")
		var font := button.get_theme_font("font")
		for index in button.text.length():
			_check(font.has_char(button.text.unicode_at(index)), "Bundled button font must support every label character.")
		_check(not button.pressed.get_connections().is_empty(), "Preserve the button's action connection.")
	dialog.queue_free()
	print("Assignment button glyphs: %d failures" % _failures)
	quit(1 if _failures else 0)
