extends RefCounted
## Show the maximum map awards, not a forecast of the final score. The server
## scores ownership at mission end using the time each point was taken.
static func describe(state: GameState) -> String:
	if state == null or state.map_data == null or state.survival_mode or state.tutorial_mode:
		return ""
	if GameModeManager.is_local_multiplayer() and NetworkClient.solo_mode == "survival":
		return ""
	var team := state.local_team_id()
	var key := "us_points" if team == Team.USA else "gm_points"
	var places := PackedStringArray()
	for entry in state.map_data.victory_points:
		var points := ScenarioRules.effective_vp_award(float(entry.get(key, 0)), 0.0)
		if points <= 0:
			continue
		var place := str(entry.get("name", "")).strip_edges()
		if place.is_empty():
			place = "VP (%d, %d)" % [int(entry.get("x", 0)), int(entry.get("y", 0))]
		places.append("%s: %d" % [place, points])
	if places.is_empty():
		return ""
	return "Hold at mission end (%s, max points): %s. Later captures earn fewer points." % [
		Team.display_name(team), "; ".join(places)]
