extends SceneTree

var _failures := 0


func _initialize() -> void:
	call_deferred("_run")


func _check(condition: bool, name: String) -> void:
	if not condition:
		_failures += 1
		push_error("Touch: " + name)


func _run() -> void:
	var input := BattlefieldGestures.new()
	input.press(0, Vector2(200, 100))
	_check(input.move(0, Vector2(203, 102)).is_empty(), "small jitter remains a tap")
	_check(input.release(0, Vector2(203, 102), false), "tap dispatches exactly on release")
	_check(not input.release(0, Vector2(203, 102), false), "duplicate release is ignored")

	input.press(1, Vector2(30, 30))
	var drag := input.move(1, Vector2(60, 70))
	_check(drag.before == Vector2(30, 30) and drag.after == Vector2(60, 70), "one finger pans")
	_check(not input.release(1, Vector2(60, 70), false), "a pan cannot issue an order")

	input.press(0, Vector2(100, 120))
	input.press(1, Vector2(140, 120))
	var pinch := input.move(1, Vector2(180, 120))
	_check(is_equal_approx(pinch.scale, 2.0), "pinch uses relative two-finger distance")
	_check(pinch.before == Vector2(120, 120) and pinch.after == Vector2(140, 120), "pinch preserves moving anchor")
	_check(not input.release(1, Vector2(180, 120), false), "pinch release never taps")
	_check(not input.release(0, Vector2(100, 120), false), "last pinch release also suppressed")

	input.press(0, Vector2.ZERO)
	_check(not input.release(0, Vector2.ZERO, true), "browser touchcancel cannot issue an order")
	input.press(0, Vector2.ZERO)
	input.reset()
	_check(not input.release(0, Vector2.ZERO, false), "app switch clears held fingers")

	var toolbar := TouchOrderBar.new()
	root.add_child(toolbar)
	var events: Array = []
	toolbar.order_chosen.connect(func(order: String, scope: int): events.append([order, scope]))
	toolbar._choose_order("run")
	toolbar._select_scope(3)
	toolbar._choose_order("crawl")
	_check(events == [["run", 0], ["crawl", 3]], "touch toolbar preserves squad and individual scope")
	toolbar.set_target_text("Pick a tile", false, true)
	_check(toolbar._apply_button.disabled, "an unconfirmed tile cannot be sent")
	toolbar.set_target_text("Tile 20, 21", true)
	_check(not toolbar._apply_button.disabled, "a preview makes Apply available")
	print("Touch smoke: %d failures" % _failures)
	quit(1 if _failures else 0)
