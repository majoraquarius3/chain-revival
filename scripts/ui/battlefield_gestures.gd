class_name BattlefieldGestures
extends RefCounted
## Tracks map touches only. Any drag, second contact, or canceled release
## claims the whole gesture for the camera; none can become a map tap.

const DRAG_DISTANCE := 15.0
var _fingers: Dictionary = {}
var _start := Vector2.ZERO
var _camera_gesture := false


func is_active() -> bool:
	return not _fingers.is_empty()


func owns(index: int) -> bool:
	return _fingers.has(index)


func reset() -> void:
	_fingers.clear()
	_camera_gesture = false


func press(index: int, point: Vector2) -> void:
	if _fingers.is_empty():
		_start = point
		_camera_gesture = false
	else:
		_camera_gesture = true
	_fingers[index] = point


func move(index: int, point: Vector2) -> Dictionary:
	if not owns(index):
		return {}
	var before: Vector2 = _fingers[index]
	if _fingers.size() == 1:
		_fingers[index] = point
		if not _camera_gesture:
			if point.distance_to(_start) < DRAG_DISTANCE:
				return {}
			_camera_gesture = true
			before = _start
		return {"before": before, "after": point, "scale": 1.0}
	if _fingers.size() != 2:
		_fingers[index] = point
		return {}
	var indices := _fingers.keys()
	var other: Vector2 = _fingers[indices[1] if indices[0] == index else indices[0]]
	_fingers[index] = point
	var previous_span := before.distance_to(other)
	var next_span := point.distance_to(other)
	# Near-coincident fingers should pan rather than jump to maximum zoom.
	var factor := next_span / previous_span if minf(previous_span, next_span) >= 12.0 else 1.0
	return {"before": (before + other) * 0.5, "after": (point + other) * 0.5, "scale": factor}


func release(index: int, point: Vector2, canceled: bool) -> bool:
	if not owns(index):
		return false
	var tap := not canceled and not _camera_gesture and _fingers.size() == 1 and point.distance_to(_start) < DRAG_DISTANCE
	_fingers.erase(index)
	if _fingers.is_empty():
		reset()
	return tap
