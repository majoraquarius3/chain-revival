class_name TouchOrderBar
extends PanelContainer

signal order_chosen(order: String, scope: int)
signal scope_chosen(scope: int)
signal utility_chosen(action: String)

var selected_scope := 0
var _scope_buttons: Array[Button] = []
var _action_buttons: Dictionary = {}
var _target_text: Label
var _apply_button: Button
var _cancel_button: Button
var _cycle_label: Label
var _available := [true, true, true, true, true]


func _ready() -> void:
	name = "TouchOrders"
	set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_WIDE)
	offset_left = 10
	offset_right = -10
	offset_bottom = -9
	offset_top = -225
	var box := StyleBoxFlat.new()
	box.bg_color = Color("202923")
	box.border_color = Color("8d977c")
	box.set_border_width_all(2)
	for side in [SIDE_LEFT, SIDE_RIGHT, SIDE_TOP, SIDE_BOTTOM]:
		box.set_content_margin(side, 8)
	add_theme_stylebox_override("panel", box)
	var rows := VBoxContainer.new()
	rows.add_theme_constant_override("separation", 4)
	add_child(rows)

	var scope_row := _make_row(rows)
	for id in range(5):
		var button := _button(scope_row, "All" if id == 0 else str(id), _select_scope.bind(id), 64.0)
		button.toggle_mode = true
		_scope_buttons.append(button)
	_button(scope_row, "Center", utility_chosen.emit.bind("center"), 64.0)
	_button(scope_row, "Left", utility_chosen.emit.bind("rotate_left"), 64.0)
	_button(scope_row, "Right", utility_chosen.emit.bind("rotate_right"), 64.0)
	_button(scope_row, "Menu", utility_chosen.emit.bind("menu"), 64.0)

	var action_row := _make_row(rows)
	for entry in [["Run", "run"], ["Crawl", "crawl"], ["Fire at", "fire"], ["Face", "face"],
		["Grenade", "grenade"], ["Stance", "stance"], ["Fire mode", "fire_mode"]]:
		var action := str(entry[1])
		_action_buttons[action] = _button(action_row, str(entry[0]), _choose_order.bind(action), 66.0)

	var preview_row := _make_row(rows)
	_target_text = Label.new()
	_target_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_target_text.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_target_text.add_theme_font_size_override("font_size", 23)
	_target_text.add_theme_color_override("font_color", Color("f0e9d0"))
	preview_row.add_child(_target_text)
	_cycle_label = Label.new()
	_cycle_label.add_theme_font_size_override("font_size", 23)
	_cycle_label.add_theme_color_override("font_color", Color("f0e9d0"))
	preview_row.add_child(_cycle_label)
	_cancel_button = _button(preview_row, "Cancel", utility_chosen.emit.bind("cancel"), 60.0, false)
	_apply_button = _button(preview_row, "Apply", utility_chosen.emit.bind("apply"), 60.0, false)
	_update_scope()
	set_target_text("Drag map · Pinch to zoom", false)


func set_target_text(line: String, can_apply: bool, can_cancel := false) -> void:
	_target_text.text = line
	_apply_button.disabled = not can_apply
	_cancel_button.disabled = not (can_cancel or can_apply)


func set_clock(value: String) -> void:
	_cycle_label.text = value


func set_scope_available(id: int, value: bool) -> void:
	if _available[id] == value:
		return
	_available[id] = value
	if not value and id == selected_scope:
		_select_scope(0 if _available[0] else _available.find(true))
	_update_scope()


func update_actions(valid: Dictionary) -> void:
	for key in _action_buttons:
		_action_buttons[key].disabled = not valid.get(key, true)


func _choose_order(action: String) -> void:
	order_chosen.emit(action, selected_scope)


func _select_scope(id: int) -> void:
	if id < 0 or not _available[id]:
		return
	selected_scope = id
	_update_scope()
	scope_chosen.emit(id)


func _update_scope() -> void:
	for id in range(_scope_buttons.size()):
		_scope_buttons[id].set_pressed_no_signal(id == selected_scope)
		_scope_buttons[id].disabled = not _available[id]


func _make_row(parent: VBoxContainer) -> HBoxContainer:
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 5)
	parent.add_child(row)
	return row


func _button(parent: HBoxContainer, label: String, handler: Callable, height: float, expand := true) -> Button:
	var button := Button.new()
	button.text = label
	button.custom_minimum_size = Vector2(78, height)
	button.add_theme_font_size_override("font_size", 23)
	button.size_flags_horizontal = Control.SIZE_EXPAND_FILL if expand else Control.SIZE_FILL
	button.pressed.connect(handler)
	parent.add_child(button)
	return button
