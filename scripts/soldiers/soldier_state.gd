class_name SoldierState
extends RefCounted
## Pure gameplay data for one soldier. No rendering references.
##
## Mutations happen only through ActionResolver (via Fireteam helpers or CombatSystem).

const MovementModeClass := preload("res://scripts/enums/movement_mode.gd")
const PositionStateClass := preload("res://scripts/enums/position_state.gd")
const FireControlStateClass := preload("res://scripts/enums/fire_control_state.gd")
const WeaponRegistryClass := preload("res://scripts/combat/weapon_registry.gd")
const WeaponDataClass := preload("res://scripts/combat/weapon_data.gd")
const WeaponTypeClass := preload("res://scripts/enums/weapon_type.gd")
const FireteamLoadoutClass := preload("res://scripts/soldiers/fireteam_loadout.gd")
const StressLabelsClass := preload("res://scripts/combat/stress_labels.gd")
const GrenadePolicyClass := preload("res://scripts/gameplay_policies/grenade_policy.gd")
const MovementPolicyClass := preload("res://scripts/gameplay_policies/movement_policy.gd")

## Bumped whenever any soldier's grid_position changes (incl. tests teleporting).
## GameState uses this to rebuild the O(1) occupancy map only when needed.
static var position_generation: int = 0

var soldier_id: int = 1
var team_id: int = Team.USA
var weapon_id: String = ""
var weapon_type: int = WeaponTypeClass.RIFLE
var weapon_name: String = ""
## Carried equipment IDs (e.g. ammunition_box). Not a weapon swap — separate from weapon_id.
var equipment: Array[String] = []
var _grid_position: Vector2i = Vector2i.ZERO
var grid_position: Vector2i:
	get:
		return _grid_position
	set(value):
		if _grid_position == value:
			return
		_grid_position = value
		position_generation += 1
var facing_direction: Vector2i = FacingDirection.NORTH
var current_path: Array[Vector2i] = []
var is_moving: bool = false
## Next index in current_path the soldier is advancing toward (1..size-1 while moving).
var path_index: int = 0
## Accumulated sim msec toward the current path step.
var move_accum_msec: int = 0
## Cost in sim msec for the current path step (from path[path_index-1] → path[path_index]).
var move_step_cost_msec: int = 0
## Effective speed multiplier for the active path (mode × stress).
var move_speed_mult: float = 1.0
## Diagnostics — when the current path was assigned / last tile advance (sim clock).
var path_assigned_msec: int = 0
var last_successful_move_msec: int = 0
var ammo_current: int = 0
var ammo_max: int = 0
## RECOVERED MarksMan — subtracted from combat range in the hit denominator (default 0).
var marksman: float = 0.0
## TUNED placeholder for Stage 7 (angle / movement). No authentic distribution recovered.
var shooting_speed: float = 1.0
var is_dead: bool = false
var position_state: int = PositionStateClass.UP
## Target stance while a stand↔prone transition anim plays (−1 = none).
## Authoritative position_state is applied immediately; pending only gates presentation.
var pending_position_state: int = -1
var movement_mode: int = MovementModeClass.RUN
var fire_control_state: int = FireControlStateClass.FIRE_AT_WILL
var stress: float = 0.0
## Set when suppressed this combat tick; skips stress recovery until next tick.
var received_suppression_this_tick: bool = false
## Timestamp of last fired burst (presentation / spotting / cooldown helpers).
var last_shot_msec: int = 0
## Set when a shot/burst actually fires; used by spotting (easier to detect for ~2s).
var last_fired_msec: int = 0
## Aim/fire cycle deadline (base_fire_cycle_sec); while in the future, status shows "Aiming".
var fire_ready_after_msec: int = 0
var engaged_target_team_id: int = -1
var engaged_target_soldier_id: int = -1
## SimulationClock msec when the current engagement last failed validity; 0 = valid.
var engaged_target_lost_msec: int = 0
## Manual Fire At order active — keep firing at priority target until cleared.
var sustained_fire: bool = false
## Last known enemy positions keyed by CombatSystem.enemy_tracking_key().
var last_seen_enemy_positions: Dictionary = {}
var last_seen_enemy_msec: Dictionary = {}
var grenade_count: int = GrenadePolicyClass.DEFAULT_STARTING_COUNT
var stunned_until_msec: int = 0
var pending_grenade_target: Vector2i = Vector2i(-999, -999)
var grenade_explode_at_msec: int = 0
## When true, soldier stands automatically once grenade stun expires.
var stand_on_stun_recovery: bool = false
## Set by grenade stun — AI clears cover settlement and re-evaluates before resuming.
var needs_cover_recheck: bool = false
## Stance at the moment of death (before mark_killed forces DOWN for corpse posture).
## Presentation uses this for hit_standing vs hit_prone selection.
var stance_at_death: int = PositionStateClass.UP
## Authoritative static corpse family code (e.g. "ADFUS", "GDLYS"). Chosen once at death.
var death_sprite_family: String = ""

## Stable object ID derived from team/slot (not stored separately).
var object_id: String:
	get:
		return ObjectId.soldier(team_id, soldier_id)


static func enemy_tracking_key(enemy_team_id: int, enemy_soldier_id: int) -> String:
	return ObjectId.team_soldier_key(enemy_team_id, enemy_soldier_id)


func record_last_seen_enemy(enemy: SoldierState) -> void:
	if enemy == null:
		return
	var key := enemy_tracking_key(enemy.team_id, enemy.soldier_id)
	last_seen_enemy_positions[key] = enemy.grid_position
	last_seen_enemy_msec[key] = SimulationClock.get_ticks_msec()


func get_last_seen_enemy_position(enemy_team_id: int, enemy_soldier_id: int) -> Vector2i:
	var key := enemy_tracking_key(enemy_team_id, enemy_soldier_id)
	if last_seen_enemy_positions.has(key):
		return last_seen_enemy_positions[key]
	return Vector2i(-999, -999)


func get_last_seen_enemy_msec(enemy_team_id: int, enemy_soldier_id: int) -> int:
	var key := enemy_tracking_key(enemy_team_id, enemy_soldier_id)
	if last_seen_enemy_msec.has(key):
		return int(last_seen_enemy_msec[key])
	return 0


func _init(id: int = 1, start_cell: Vector2i = Vector2i.ZERO, team: int = Team.USA) -> void:
	soldier_id = id
	team_id = team
	grid_position = start_cell
	_apply_default_loadout()


func _apply_default_loadout() -> void:
	## Deployment: faction rifle only with starting ammo; specials come from Assign Weapons.
	var loadout_weapon_id := FireteamLoadoutClass.deployment_weapon_id_for_soldier(
		team_id,
		soldier_id,
	)
	if loadout_weapon_id.is_empty():
		return
	assign_weapon(loadout_weapon_id, true)


## Bind soldier to a weapon definition (stats come from WeaponRegistry, not duplicated here).
func assign_weapon(weapon_id_value: String, refill_ammo: bool = false) -> void:
	var weapon := WeaponRegistryClass.get_weapon(weapon_id_value)
	if weapon == null:
		return
	weapon_id = weapon_id_value
	weapon_type = weapon.weapon_type
	weapon_name = weapon.weapon_name
	## ammo_max stores the weapon's starting load (for box bonus size / UI), not a hard carry cap.
	ammo_max = weapon.ammo_capacity
	if refill_ammo or ammo_current <= 0:
		ammo_current = ammo_max


## Ammo added by one Ammunition Box for the currently held weapon (stackable, no hard cap).
func ammo_box_bonus() -> int:
	return maxi(1, ammo_max) if ammo_max > 0 else 70


func add_ammo_from_box() -> int:
	var bonus := ammo_box_bonus()
	ammo_current += bonus
	return bonus


func get_weapon_data() -> WeaponDataClass:
	return WeaponRegistryClass.get_weapon(weapon_id)


func add_equipment(item_id: String) -> void:
	if item_id.is_empty():
		return
	equipment.append(item_id)


func remove_equipment(item_id: String) -> bool:
	var idx := equipment.find(item_id)
	if idx < 0:
		return false
	equipment.remove_at(idx)
	return true


func equipment_count(item_id: String) -> int:
	var n := 0
	for e in equipment:
		if e == item_id:
			n += 1
	return n


func is_alive() -> bool:
	return not is_dead


func is_stunned() -> bool:
	return SimulationClock.get_ticks_msec() < stunned_until_msec


func has_pending_grenade() -> bool:
	return grenade_explode_at_msec > 0


func clear_pending_grenade() -> void:
	grenade_explode_at_msec = 0
	pending_grenade_target = Vector2i(-999, -999)


func kill_from_grenade() -> void:
	mark_killed()


func clear_pending_position() -> void:
	pending_position_state = -1


func mark_killed() -> void:
	## Capture living stance before corpse posture is forced DOWN.
	stance_at_death = position_state
	is_dead = true
	position_state = PositionStateClass.DOWN
	clear_pending_position()
	stunned_until_msec = 0
	stand_on_stun_recovery = false
	needs_cover_recheck = false
	clear_path()
	end_sustained_fire()
	reset_fire_prep()
	## A grenade already thrown still goes off if the thrower is shot during the fuse
	## (matches the server; previously it silently vanished).
	_select_death_sprite_family_once()


## Pick a faction corpse family exactly once via GameRandom (authoritative).
func _select_death_sprite_family_once() -> void:
	if not death_sprite_family.is_empty():
		return
	var pool := AnimationDatabase.dead_static_variants_for_team(team_id)
	if pool.is_empty():
		push_error("SoldierState: empty dead_static pool for team %d" % team_id)
		return
	var index := GameRandom.randi_range(0, pool.size() - 1)
	death_sprite_family = str(pool[index])
	GameLog.log_system(
		"dead_static | %s | soldier_id=%d | family=%s | selected=authoritative"
		% [Team.display_name(team_id).to_lower(), soldier_id, death_sprite_family]
	)


## Ensure dead soldiers always have a valid family (legacy saves / missing field).
func ensure_death_sprite_family() -> void:
	if not is_dead:
		return
	var pool := AnimationDatabase.dead_static_variants_for_team(team_id)
	if pool.is_empty():
		return
	var code := death_sprite_family.strip_edges().to_upper()
	if not code.is_empty() and code in pool:
		death_sprite_family = code
		return
	## Deterministic fallback — does not consume GameRandom stream.
	var seed_value := GameRandom.get_seed()
	var mixed := absi(soldier_id * 7919 + team_id * 104729 + seed_value * 31)
	death_sprite_family = str(pool[mixed % pool.size()])


func apply_stun(duration_sec: float = 4.0) -> void:
	stunned_until_msec = maxi(stunned_until_msec, SimulationClock.get_ticks_msec() + int(duration_sec * 1000.0))
	clear_path()
	end_sustained_fire()
	reset_fire_prep()


func apply_grenade_stun(duration_sec: float = 6.0, preserve_pending_grenade: bool = false) -> void:
	## Path State = Stop, UMoveMode = crawl, Blocking via occupancy, no fire/orders until expiry.
	stunned_until_msec = maxi(stunned_until_msec, SimulationClock.get_ticks_msec() + int(maxf(duration_sec, 0.0) * 1000.0))
	position_state = PositionStateClass.DOWN
	movement_mode = MovementModeClass.CRAWL
	clear_pending_position()
	stand_on_stun_recovery = true
	needs_cover_recheck = true
	clear_path()
	end_sustained_fire()
	reset_fire_prep()
	## The offline combat system can unregister a queued throw. Online the
	## server already accepted it and owns the fuse; only an explosion clears it.
	if not preserve_pending_grenade:
		clear_pending_grenade()


## Stand back up after grenade stun ends. Returns true when posture changed.
## needs_cover_recheck stays set so AI re-evaluates cover before resuming.
func recover_from_stun_if_expired() -> bool:
	if is_dead or is_stunned() or not stand_on_stun_recovery:
		return false
	stand_on_stun_recovery = false
	if position_state != PositionStateClass.DOWN:
		return false
	clear_pending_position()
	position_state = PositionStateClass.UP
	movement_mode = MovementModeClass.RUN
	return true


func activity_status_label(map_data = null) -> String:
	if is_dead:
		return "Dead"
	if is_stunned():
		return "Stunned"
	if has_pending_grenade():
		return "Throwing"
	if is_moving:
		return MovementModeClass.status_name(movement_mode)
	if fire_ready_after_msec > SimulationClock.get_ticks_msec():
		return "Aiming"
	if stress >= GameplayPolicies.suppression.band_nervous:
		return StressLabelsClass.state_label(stress)
	var in_cover := _has_adjacent_cover(map_data)
	if position_state == PositionStateClass.DOWN:
		return "Cover (Prone)" if in_cover else "Prone"
	return "Cover" if in_cover else "Standing"


func _has_adjacent_cover(map_data) -> bool:
	if map_data == null:
		return false
	for dx in range(-1, 2):
		for dy in range(-1, 2):
			if dx == 0 and dy == 0:
				continue
			var cell := grid_position + Vector2i(dx, dy)
			if map_data.obstruction_height(cell) >= 1:
				return true
	return false


func set_engaged_target(target_team_id: int, target_soldier_id: int) -> bool:
	## Returns true when the target changed. Target changes restart the aim/fire cycle.
	var unchanged := (
		engaged_target_team_id == target_team_id
		and engaged_target_soldier_id == target_soldier_id
	)
	engaged_target_team_id = target_team_id
	engaged_target_soldier_id = target_soldier_id
	engaged_target_lost_msec = 0
	if unchanged:
		return false
	fire_ready_after_msec = 0
	last_shot_msec = 0
	return true


func clear_engaged_target() -> void:
	engaged_target_team_id = -1
	engaged_target_soldier_id = -1
	engaged_target_lost_msec = 0


func is_engaged() -> bool:
	return engaged_target_team_id >= 0 and engaged_target_soldier_id > 0


func is_sustained_fire() -> bool:
	return sustained_fire


func begin_sustained_fire() -> void:
	sustained_fire = true


func end_sustained_fire() -> void:
	sustained_fire = false
	clear_engaged_target()
	reset_fire_prep()


func clear_engagement() -> void:
	clear_engaged_target()
	reset_fire_prep()


func reset_fire_prep() -> void:
	fire_ready_after_msec = 0


func clear_path() -> void:
	current_path.clear()
	is_moving = false
	path_index = 0
	move_accum_msec = 0
	move_step_cost_msec = 0
	move_speed_mult = 1.0
	path_assigned_msec = 0


## Travel heading for the angle hit term (path step while moving, else facing).
func movement_heading() -> Vector2i:
	if is_moving and path_index >= 0 and path_index < current_path.size():
		var step := current_path[path_index] - grid_position
		if step != Vector2i.ZERO:
			return FacingDirection.from_step(step)
	return FacingDirection.normalize(facing_direction)


func assign_path(path: Array[Vector2i], speed_mult: float = 1.0) -> void:
	if is_dead:
		return
	var preserved_accum := 0
	if (
		is_moving
		and path.size() > 1
		and path_index > 0
		and path_index < current_path.size()
		and path[0] == grid_position
		and current_path[path_index] == path[1]
	):
		preserved_accum = move_accum_msec
	current_path = path.duplicate()
	move_speed_mult = speed_mult
	move_accum_msec = preserved_accum
	path_index = 1
	is_moving = current_path.size() > 1
	if is_moving:
		path_assigned_msec = SimulationClock.get_ticks_msec()
		move_step_cost_msec = MovementPolicyClass.step_cost_msec(
			current_path[0],
			current_path[1],
			move_speed_mult,
		)
		# Movement cancels fire orders; Fire At Will may reacquire after stopping.
		clear_engagement()
		end_sustained_fire()
	else:
		move_step_cost_msec = 0
		path_index = 0
		path_assigned_msec = 0


func to_dict() -> Dictionary:
	return {
		"soldier_id": soldier_id,
		"team_id": team_id,
		"weapon_id": weapon_id,
		"weapon_type": weapon_type,
		"weapon_name": weapon_name,
		"equipment": equipment.duplicate(),
		"grid_x": grid_position.x,
		"grid_y": grid_position.y,
		"facing_x": facing_direction.x,
		"facing_y": facing_direction.y,
		"ammo_current": ammo_current,
		"ammo_max": ammo_max,
		"is_dead": is_dead,
		"position_state": position_state,
		"movement_mode": movement_mode,
		"fire_control_state": fire_control_state,
		"stress": stress,
		"grenade_count": grenade_count,
		"stunned_until_msec": stunned_until_msec,
		"death_sprite_family": death_sprite_family,
	}


static func from_dict(data: Dictionary) -> SoldierState:
	var state := SoldierState.new(
		int(data.get("soldier_id", 1)),
		Vector2i(int(data.get("grid_x", 0)), int(data.get("grid_y", 0))),
		int(data.get("team_id", Team.USA)),
	)
	state.facing_direction = FacingDirection.normalize(
		Vector2i(int(data.get("facing_x", 0)), int(data.get("facing_y", -1))),
	)
	var saved_weapon_id := str(data.get("weapon_id", ""))
	if saved_weapon_id.is_empty():
		state._apply_default_loadout()
	else:
		state.assign_weapon(saved_weapon_id, false)
	state.ammo_current = int(data.get("ammo_current", state.ammo_max))
	state.ammo_max = int(data.get("ammo_max", state.ammo_max))
	state.equipment.clear()
	var saved_equipment: Variant = data.get("equipment", [])
	if saved_equipment is Array:
		for item in saved_equipment:
			var item_id := str(item)
			if not item_id.is_empty():
				state.equipment.append(item_id)
	state.is_dead = bool(data.get("is_dead", false))
	state.position_state = int(data.get("position_state", PositionStateClass.UP))
	state.movement_mode = int(data.get("movement_mode", MovementModeClass.RUN))
	state.fire_control_state = int(data.get("fire_control_state", FireControlStateClass.FIRE_AT_WILL))
	state.stress = float(data.get("stress", 0.0))
	state.grenade_count = int(data.get("grenade_count", GrenadePolicyClass.DEFAULT_STARTING_COUNT))
	state.stunned_until_msec = int(data.get("stunned_until_msec", 0))
	state.death_sprite_family = str(data.get("death_sprite_family", "")).strip_edges().to_upper()
	state.ensure_death_sprite_family()
	return state
