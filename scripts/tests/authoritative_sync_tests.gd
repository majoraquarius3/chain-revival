extends Node
## Headless tests for applying server face / stance / move results on both replicas.
## Run: Godot --headless --path <project> res://scripts/tests/authoritative_sync_tests.tscn

const MapDataClass := preload("res://scripts/map/map_data.gd")
const GameSessionClass := preload("res://scripts/core/game_session.gd")
const ActionResolverClass := preload("res://scripts/core/action_resolver.gd")
const AuthoritativeSyncClass := preload("res://scripts/network/authoritative_sync.gd")
const ActionResultClass := preload("res://scripts/core/action_result.gd")
const PositionStateClass := preload("res://scripts/enums/position_state.gd")
const MovementModeClass := preload("res://scripts/enums/movement_mode.gd")

var _failed: int = 0
var _passed: int = 0


func _ready() -> void:
	SimulationClock.reset()
	GameRandom.reseed(GameRandom.DEFAULT_SEED)
	GameplayPolicies.reset_all_to_defaults()
	_test_face_result_both_replicas()
	_test_position_result_both_replicas()
	_test_move_result_stance_and_mode()
	_test_snapshot_restores_facing_stance_mode()
	_test_fire_control_and_target_both_replicas()
	_test_corner_shot_geometry()
	_test_authoritative_grenade_inventory()
	_test_authoritative_stun_recovery()
	_test_stunned_thrower_retains_grenade()
	_test_overlapping_stuns_preserve_later_expiry()
	print("")
	print("Authoritative sync tests: %d passed, %d failed" % [_passed, _failed])
	get_tree().quit(1 if _failed > 0 else 0)


func _assert(name: String, condition: bool, detail: String = "") -> void:
	if condition:
		_passed += 1
		print("[PASS] %s" % name)
	else:
		_failed += 1
		print("[FAIL] %s — %s" % [name, detail if not detail.is_empty() else "assertion failed"])


func _make_game_state() -> GameState:
	var map_data: MapDataClass = MapDataClass.create_default()
	var session := GameSessionClass.new(
		map_data.team_1_spawn_points,
		map_data.team_2_spawn_points,
	)
	var game_state := session.create_game_state(map_data)
	ActionResolverClass.apply_match_start_setup(game_state)
	return game_state


func _test_face_result_both_replicas() -> void:
	var usa := _make_game_state()
	var germany := _make_game_state()
	var payload := {
		"success": true,
		"statusMessage": "USA Soldier 1 facing EAST.",
		"faceUpdates": [
			{"teamId": Team.USA, "soldierId": 1, "facing": {"x": 1, "y": 0}},
		],
	}
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	AuthoritativeSyncClass.apply_face_result(usa, result)
	AuthoritativeSyncClass.apply_face_result(germany, result)
	var a: SoldierState = usa.get_soldier(Team.USA, 1)
	var b: SoldierState = germany.get_soldier(Team.USA, 1)
	_assert("face both replicas", a.facing_direction == Vector2i(1, 0) and a.facing_direction == b.facing_direction)


func _test_position_result_both_replicas() -> void:
	var usa := _make_game_state()
	var germany := _make_game_state()
	var payload := {
		"success": true,
		"statusMessage": "Soldier 1 changed to DOWN",
		"soldierUpdates": [
			{
				"teamId": Team.USA,
				"soldierId": 1,
				"facing": {"x": 0, "y": -1},
				"positionState": PositionStateClass.DOWN,
				"movementMode": MovementModeClass.RUN,
			},
		],
		"stanceTransitionOrders": [
			{"teamId": Team.USA, "soldierId": 1, "targetPositionState": PositionStateClass.DOWN},
		],
		"movementHalts": [],
	}
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	AuthoritativeSyncClass.apply_position_result(usa, result)
	AuthoritativeSyncClass.apply_position_result(germany, result)
	var a: SoldierState = usa.get_soldier(Team.USA, 1)
	var b: SoldierState = germany.get_soldier(Team.USA, 1)
	_assert(
		"stance both replicas",
		a.position_state == PositionStateClass.DOWN
		and b.position_state == PositionStateClass.DOWN
		and a.pending_position_state == PositionStateClass.DOWN
		and b.pending_position_state == PositionStateClass.DOWN,
	)


func _test_move_result_stance_and_mode() -> void:
	var usa := _make_game_state()
	var germany := _make_game_state()
	var start: Vector2i = usa.get_soldier(Team.USA, 1).grid_position
	var dest := start + Vector2i(1, 0)
	var payload := {
		"success": true,
		"statusMessage": "run",
		"moveOrders": [
			{
				"teamId": Team.USA,
				"soldierId": 1,
				"path": [{"x": start.x, "y": start.y}, {"x": dest.x, "y": dest.y}],
				"speedMult": 2.0,
				"movementMode": MovementModeClass.WALK,
				"positionState": PositionStateClass.UP,
			},
		],
		"movementHalts": [],
		"soldierUpdates": [
			{
				"teamId": Team.USA,
				"soldierId": 1,
				"facing": {"x": 1, "y": 0},
				"positionState": PositionStateClass.UP,
				"movementMode": MovementModeClass.WALK,
			},
		],
	}
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	AuthoritativeSyncClass.apply_move_result(usa, result)
	AuthoritativeSyncClass.apply_move_result(germany, result)
	var a: SoldierState = usa.get_soldier(Team.USA, 1)
	var b: SoldierState = germany.get_soldier(Team.USA, 1)
	_assert(
		"move mode both replicas",
		a.movement_mode == MovementModeClass.WALK
		and b.movement_mode == MovementModeClass.WALK
		and a.position_state == PositionStateClass.UP
		and a.is_moving
		and b.is_moving,
	)


func _test_snapshot_restores_facing_stance_mode() -> void:
	var game_state := _make_game_state()
	var snapshot := {
		"soldiers": [
			{
				"teamId": Team.USA,
				"soldierId": 1,
				"gridPosition": {"x": 3, "y": 4},
				"facing": {"x": -1, "y": 1},
				"positionState": PositionStateClass.DOWN,
				"movementMode": MovementModeClass.CRAWL,
				"isDead": false,
				"isMoving": false,
				"currentPath": [],
				"pathIndex": 0,
				"moveSpeedMult": 0.3,
			},
		],
	}
	AuthoritativeSyncClass.apply_snapshot(game_state, snapshot)
	var soldier: SoldierState = game_state.get_soldier(Team.USA, 1)
	_assert("snapshot facing", soldier.facing_direction == Vector2i(-1, 1))
	_assert("snapshot stance", soldier.position_state == PositionStateClass.DOWN)
	_assert("snapshot movementMode", soldier.movement_mode == MovementModeClass.CRAWL)


func _test_fire_control_and_target_both_replicas() -> void:
	var usa := _make_game_state()
	var germany := _make_game_state()
	var payload := {
		"success": true,
		"statusMessage": "Priority target Germany Soldier 1.",
		"syncFireAtUi": true,
		"targetUpdates": [
			{
				"teamId": Team.USA,
				"soldierId": 1,
				"fireControlState": FireControlState.FIRE_AT_WILL,
				"engagedTargetTeamId": Team.GERMANY,
				"engagedTargetSoldierId": 1,
				"sustainedFire": true,
			},
		],
		"faceUpdates": [],
		"movementHalts": [],
	}
	var result: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(payload)
	AuthoritativeSyncClass.apply_target_result(usa, result)
	AuthoritativeSyncClass.apply_target_result(germany, result)
	var a: SoldierState = usa.get_soldier(Team.USA, 1)
	var b: SoldierState = germany.get_soldier(Team.USA, 1)
	_assert(
		"fire-at both replicas",
		a.sustained_fire
		and b.sustained_fire
		and a.engaged_target_soldier_id == 1
		and b.engaged_target_soldier_id == 1
		and a.fire_control_state == FireControlState.FIRE_AT_WILL,
	)
	var hold_payload := {
		"success": true,
		"statusMessage": "Hold Fire",
		"syncFireAtUi": true,
		"targetUpdates": [
			{
				"teamId": Team.USA,
				"soldierId": 1,
				"fireControlState": FireControlState.HOLD_FIRE,
				"engagedTargetTeamId": -1,
				"engagedTargetSoldierId": -1,
				"sustainedFire": false,
			},
		],
	}
	var hold: ActionResultClass = AuthoritativeSyncClass.action_result_from_payload(hold_payload)
	AuthoritativeSyncClass.apply_target_result(usa, hold)
	AuthoritativeSyncClass.apply_target_result(germany, hold)
	_assert(
		"hold-fire both replicas",
		a.fire_control_state == FireControlState.HOLD_FIRE
		and b.fire_control_state == FireControlState.HOLD_FIRE
		and not a.is_engaged()
		and not b.is_engaged(),
	)


func _test_authoritative_grenade_inventory() -> void:
	var game_state := _make_game_state()
	var soldier: SoldierState = game_state.get_soldier(Team.USA, 1)
	var another: SoldierState = game_state.get_soldier(Team.USA, 2)
	var result := ActionResultClass.new()
	result.success = true
	result.throw_orders = [
		{"team_id": Team.USA, "soldier_id": 1, "grenadeCount": 2,
			"grenadeExplodeAtMsec": 1500, "targetCell": {"x": 1, "y": 2}},
		{"team_id": Team.USA, "soldier_id": 2, "grenadeCount": 1,
			"grenadeExplodeAtMsec": 1600, "targetCell": {"x": 1, "y": 2}},
	]
	AuthoritativeSyncClass.apply_grenade_throw(game_state, result)
	_assert("squad grenade counts and in-flight flags", soldier.grenade_count == 2
		and another.grenade_count == 1 and soldier.has_pending_grenade()
		and another.has_pending_grenade() and another.pending_grenade_target == Vector2i(1, 2))
	AuthoritativeSyncClass.apply_grenade_explode(game_state, {
		"throwerTeamId": Team.USA, "throwerId": 1,
	})
	_assert("grenade explosion clears only that thrower's in-flight flag", not soldier.has_pending_grenade()
		and another.has_pending_grenade() and soldier.grenade_count == 2)


func _test_authoritative_stun_recovery() -> void:
	var game_state := _make_game_state()
	var soldier: SoldierState = game_state.get_soldier(Team.USA, 1)
	AuthoritativeSyncClass.apply_snapshot(game_state, {
		"simMsec": 100, "soldiers": [{
			"teamId": Team.USA, "soldierId": 1, "positionState": PositionStateClass.DOWN,
			"movementMode": MovementModeClass.CRAWL, "stunnedUntilMsec": 6000,
			"standOnStunRecovery": true,
		}],
	})
	_assert("snapshot restores pending stun recovery", soldier.is_stunned() and soldier.stand_on_stun_recovery)
	var result := AuthoritativeSyncClass.apply_stun_recovered(game_state, {
		"simMsec": 6000, "soldiers": [{
			"teamId": Team.USA, "soldierId": 1, "positionState": PositionStateClass.UP,
			"movementMode": MovementModeClass.RUN,
		}],
	})
	_assert("stun recovery clears lock and animates stand without an order",
		not soldier.is_stunned() and not soldier.stand_on_stun_recovery
		and soldier.movement_mode == MovementModeClass.RUN
		and result.refresh_views and result.stance_transition_orders.size() == 1)


func _test_stunned_thrower_retains_grenade() -> void:
	var game_state := _make_game_state()
	var soldier: SoldierState = game_state.get_soldier(Team.USA, 1)
	soldier.grenade_explode_at_msec = 1900
	soldier.pending_grenade_target = Vector2i(2, 3)
	AuthoritativeSyncClass.apply_grenade_explode(game_state, {
		"simMsec": 350, "throwerTeamId": Team.GERMANY, "throwerId": 1,
		"stunned": [{"teamId": Team.USA, "soldierId": 1, "durationSec": 5.0}],
	})
	_assert("stun preserves another thrower's accepted grenade", soldier.is_stunned()
		and soldier.grenade_explode_at_msec == 1900 and soldier.pending_grenade_target == Vector2i(2, 3))


func _test_overlapping_stuns_preserve_later_expiry() -> void:
	var game_state := _make_game_state()
	var soldier: SoldierState = game_state.get_soldier(Team.USA, 1)
	SimulationClock.reset(50)
	soldier.apply_grenade_stun(6.0)
	SimulationClock.reset(150)
	soldier.apply_grenade_stun(5.0)
	_assert("shorter overlapping stun does not shorten recovery", soldier.stunned_until_msec == 6050)
	SimulationClock.reset(2000)
	soldier.apply_grenade_stun(5.0)
	_assert("later stun extends recovery", soldier.stunned_until_msec == 7000)


func _test_corner_shot_geometry() -> void:
	var shot := AuthoritativeSyncClass.combat_shot_from_payload({
		"fired": true,
		"cornerPeek": true,
		"peekSide": CoverSystem.PeekSide.LEFT,
		"cornerCell": {"x": 20, "y": 32},
		"cornerPeekFrom": {"x": 19, "y": 31},
		"cornerPeekTo": {"x": 23, "y": 31},
	})
	_assert(
		"corner shot retains authoritative side and shifted tracer endpoints",
		shot.corner_peek and shot.peek_side == CoverSystem.PeekSide.LEFT
		and shot.corner_cell == Vector2i(20, 32)
		and shot.corner_peek_from == Vector2i(19, 31)
		and shot.corner_peek_to == Vector2i(23, 31),
	)
	var old_shot := AuthoritativeSyncClass.combat_shot_from_payload({"fired": true})
	_assert(
		"old shot packets do not create fake shifted endpoints",
		old_shot.corner_peek_from == Vector2i(-999, -999)
		and old_shot.corner_peek_to == Vector2i(-999, -999),
	)
