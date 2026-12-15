class_name CocUiTheme
extends RefCounted
## Close Combat / Windows 95-era theme for the bottom command toolbar.
## Button textures are built once and shared — never regenerate per control/frame.

const PANEL_FACE := Color("8A8680")
const PANEL_FACE_DARK := Color("6E6A64")
const BUTTON_FACE := Color("C0C0C0")
const BUTTON_FACE_HOVER := Color("CACACA")
const BUTTON_FACE_PRESSED := Color("808080")
const BUTTON_FACE_DISABLED := Color("9A9A9A")
const BEVEL_LIGHT := Color("F0F0F0")
const BEVEL_DARK := Color("404040")
const TEXT_BLACK := Color("000000")
const TEXT_WHITE := Color("FFFFFF")
const TEXT_DISABLED := Color("606060")
const TEXT_MUTED := Color("1A1A1A")
const TEXT_STATUS_RED := Color("C00000")
const TEXT_CHAT_SYSTEM := Color("CC0000")
const CHAT_BG := Color("1A1A1A")
const SELECTED_TINT := Color(0.92, 0.92, 0.85, 1.0)
const FONT_PATH := "res://assets/ui/fonts/tahoma.ttf"
const FONT_FALLBACK_PATH := "res://assets/ui/fonts/microsoft_sans_serif.ttf"
const BLANK_BUTTON_PATH := "res://assets/ui/toolbar/blank_button.png"
# The recovered button has the original artwork and the same bevel as the blank.
const ORIGINAL_GRENADE_BUTTON := preload("res://assets/ui/toolbar/grenade_button.png")
const GRENADE_ART_RECT := Rect2i(3, 4, 21, 19)
## OG toolbar rows are short — one text line with minimal padding.
const FONT_SIZE := 10
const ROW_HEIGHT := 18
const BUTTON_HEIGHT := 18
const BUTTON_WIDTH_DEFAULT := 60
const GRENADE_BUTTON_SIZE := Vector2(60, 18)
## Cap the separate icon so a taller or wider toolbar does not stretch it.
const GRENADE_ICON_MAX_WIDTH := 16
const PANEL_MARGIN := 2
const BUTTON_GAP := 1

static var _cached_theme: Theme
static var _web_dialog_theme: Theme
static var _touch_dialog_theme: Theme
static var _font: Font
static var _blank_tex_normal: Texture2D
static var _blank_tex_pressed: Texture2D
static var _blank_tex_disabled: Texture2D
static var _grenade_icon: Texture2D
static var _blank_styles: Dictionary = {} ## key -> StyleBoxTexture
static var _panel_style_cached: StyleBoxTexture
static var _inset_style_cached: StyleBoxTexture
static var _chat_panel_cached: StyleBoxFlat
static var _chat_input_cached: StyleBoxFlat
static var _textures_ready: bool = false


static func get_theme() -> Theme:
	if _cached_theme == null:
		_cached_theme = build_theme()
	return _cached_theme


static func get_font() -> Font:
	if _font != null:
		return _font
	if ResourceLoader.exists(FONT_PATH):
		_font = load(FONT_PATH) as Font
	elif ResourceLoader.exists(FONT_FALLBACK_PATH):
		_font = load(FONT_FALLBACK_PATH) as Font
	else:
		var sys := SystemFont.new()
		sys.font_names = PackedStringArray(["Tahoma", "Microsoft Sans Serif", "MS Sans Serif", "Verdana"])
		_font = sys
	return _font


static func build_theme() -> Theme:
	_ensure_textures()
	var theme := Theme.new()
	var font := get_font()
	theme.default_font = font
	theme.default_font_size = FONT_SIZE

	theme.set_stylebox("panel", "PanelContainer", panel_style())
	theme.set_stylebox("panel", "Panel", panel_style())

	theme.set_stylebox("normal", "Button", blank_button_style(false, false, false))
	theme.set_stylebox("hover", "Button", blank_button_style(false, true, false))
	theme.set_stylebox("pressed", "Button", blank_button_style(true, false, false))
	theme.set_stylebox("hover_pressed", "Button", blank_button_style(true, true, false))
	theme.set_stylebox("disabled", "Button", blank_button_style(false, false, true))
	theme.set_stylebox("focus", "Button", blank_button_style(false, false, false))

	theme.set_color("font_color", "Button", TEXT_BLACK)
	theme.set_color("font_hover_color", "Button", TEXT_BLACK)
	theme.set_color("font_pressed_color", "Button", TEXT_BLACK)
	theme.set_color("font_hover_pressed_color", "Button", TEXT_BLACK)
	theme.set_color("font_disabled_color", "Button", TEXT_DISABLED)
	theme.set_color("font_focus_color", "Button", TEXT_BLACK)
	theme.set_font("font", "Button", font)
	theme.set_font_size("font_size", "Button", FONT_SIZE)
	theme.set_constant("h_separation", "Button", 2)

	theme.set_color("font_color", "Label", TEXT_BLACK)
	theme.set_font("font", "Label", font)
	theme.set_font_size("font_size", "Label", FONT_SIZE)

	theme.set_stylebox("normal", "LineEdit", chat_input_style())
	theme.set_stylebox("focus", "LineEdit", chat_input_style())
	theme.set_color("font_color", "LineEdit", TEXT_BLACK)
	theme.set_font("font", "LineEdit", font)
	theme.set_font_size("font_size", "LineEdit", FONT_SIZE)

	theme.set_constant("separation", "HBoxContainer", BUTTON_GAP)
	theme.set_constant("separation", "VBoxContainer", BUTTON_GAP)
	theme.set_constant("margin_left", "MarginContainer", PANEL_MARGIN)
	theme.set_constant("margin_top", "MarginContainer", PANEL_MARGIN)
	theme.set_constant("margin_right", "MarginContainer", PANEL_MARGIN)
	theme.set_constant("margin_bottom", "MarginContainer", PANEL_MARGIN)

	return theme


static func apply_to(node: Node) -> void:
	if node == null:
		return
	if node is Control:
		(node as Control).theme = get_theme()
	elif node is Window:
		(node as Window).theme = _get_web_dialog_theme() if OS.has_feature("web") else get_theme()


static func _get_web_dialog_theme() -> Theme:
	if _web_dialog_theme == null:
		_web_dialog_theme = get_theme().duplicate() as Theme
		var surface := StyleBoxFlat.new()
		surface.bg_color = Color("a6a39a")
		surface.content_margin_left = 16.0
		surface.content_margin_right = 16.0
		surface.content_margin_top = 16.0
		surface.content_margin_bottom = 16.0
		_web_dialog_theme.set_stylebox("panel", "AcceptDialog", surface)
		for kind in ["Label", "Button", "LineEdit"]:
			_web_dialog_theme.set_font_size("font_size", kind, 19)
		_web_dialog_theme.set_color("font_color", "LineEdit", TEXT_WHITE)
		_web_dialog_theme.set_color("font_uneditable_color", "LineEdit", TEXT_WHITE)
		_web_dialog_theme.set_color("font_placeholder_color", "LineEdit", Color("cccccc"))
	if TouchBrowser.is_active():
		if _touch_dialog_theme == null:
			_touch_dialog_theme = _web_dialog_theme.duplicate() as Theme
			_touch_dialog_theme.set_constant("buttons_min_width", "AcceptDialog", 106)
			_touch_dialog_theme.set_constant("buttons_min_height", "AcceptDialog", 69)
			_touch_dialog_theme.set_font_size("font_size", "Button", 23)
		return _touch_dialog_theme
	return _web_dialog_theme


static func selected_modulate(is_selected: bool) -> Color:
	return SELECTED_TINT if is_selected else Color.WHITE


## Shared grenade chrome — blank frame plus a separate capped icon.
static func style_grenade_button(button: Button) -> void:
	if button == null:
		return
	_ensure_textures()
	button.custom_minimum_size = GRENADE_BUTTON_SIZE
	button.add_theme_stylebox_override("normal", grenade_button_style(false, false, false))
	button.add_theme_stylebox_override("hover", grenade_button_style(false, true, false))
	button.add_theme_stylebox_override("pressed", grenade_button_style(true, false, false))
	button.add_theme_stylebox_override("hover_pressed", grenade_button_style(true, true, false))
	button.add_theme_stylebox_override("disabled", grenade_button_style(false, false, true))
	button.add_theme_stylebox_override("focus", grenade_button_style(false, false, false))
	button.icon = _grenade_icon
	button.expand_icon = false
	button.icon_alignment = HORIZONTAL_ALIGNMENT_LEFT
	button.vertical_icon_alignment = VERTICAL_ALIGNMENT_CENTER
	button.add_theme_constant_override("icon_max_width", GRENADE_ICON_MAX_WIDTH)
	button.add_theme_color_override("font_color", TEXT_WHITE)
	button.add_theme_color_override("font_hover_color", TEXT_WHITE)
	button.add_theme_color_override("font_pressed_color", TEXT_WHITE)
	button.add_theme_color_override("font_hover_pressed_color", TEXT_WHITE)
	button.add_theme_color_override("font_disabled_color", Color(0.75, 0.75, 0.75, 1.0))
	button.add_theme_color_override("font_focus_color", TEXT_WHITE)
	button.add_theme_color_override("icon_pressed_color", Color(0.72, 0.72, 0.72, 1.0))
	button.add_theme_color_override("icon_hover_pressed_color", Color(0.72, 0.72, 0.72, 1.0))
	button.add_theme_color_override("icon_disabled_color", Color(0.85, 0.85, 0.85, 1.0))
	button.add_theme_font_size_override("font_size", FONT_SIZE)
	button.alignment = HORIZONTAL_ALIGNMENT_RIGHT
	button.clip_text = true


static func chat_panel_style() -> StyleBoxFlat:
	if _chat_panel_cached != null:
		return _chat_panel_cached
	var sb := StyleBoxFlat.new()
	sb.bg_color = CHAT_BG
	sb.border_color = Color("202020")
	sb.set_border_width_all(1)
	sb.content_margin_left = 4
	sb.content_margin_top = 3
	sb.content_margin_right = 4
	sb.content_margin_bottom = 3
	_chat_panel_cached = sb
	return sb


static func chat_input_style() -> StyleBoxFlat:
	if _chat_input_cached != null:
		return _chat_input_cached
	var sb := StyleBoxFlat.new()
	sb.bg_color = CHAT_BG
	sb.border_color = Color("555555")
	sb.set_border_width_all(1)
	sb.content_margin_left = 4
	sb.content_margin_top = 2
	sb.content_margin_right = 4
	sb.content_margin_bottom = 2
	_chat_input_cached = sb
	return sb


static func inset_label_panel() -> StyleBoxTexture:
	if _inset_style_cached != null:
		return _inset_style_cached
	var w := 16
	var h := 16
	var img := Image.create(w, h, false, Image.FORMAT_RGBA8)
	img.fill(Color("9A968C"))
	_paint_bevel(img, false)
	_inset_style_cached = _style_from_texture(ImageTexture.create_from_image(img), 2, 2, 1)
	return _inset_style_cached


static func panel_style() -> StyleBoxTexture:
	if _panel_style_cached != null:
		return _panel_style_cached
	var w := 32
	var h := 32
	var img := Image.create(w, h, false, Image.FORMAT_RGBA8)
	for y in h:
		var t := float(y) / float(h - 1)
		var face := PANEL_FACE.lerp(PANEL_FACE_DARK, t * 0.4)
		for x in w:
			var n := 0.97 + 0.06 * float((x * 17 + y * 31) % 5) / 4.0
			img.set_pixel(x, y, Color(face.r * n, face.g * n, face.b * n, 1.0))
	_paint_bevel(img, true)
	_panel_style_cached = _style_from_texture(ImageTexture.create_from_image(img), 3, 4, 2)
	return _panel_style_cached


static func blank_button_style(pressed: bool, hover: bool, disabled: bool = false) -> StyleBoxTexture:
	_ensure_textures()
	## Hover uses the same chrome as normal — no extra texture work.
	if hover and not pressed and not disabled:
		return blank_button_style(false, false, false)
	var key := _style_key(pressed, false, disabled)
	if _blank_styles.has(key):
		return _blank_styles[key] as StyleBoxTexture
	var tex := _blank_tex_normal
	if disabled:
		tex = _blank_tex_disabled
	elif pressed:
		tex = _blank_tex_pressed
	var content_l := 4 if pressed else 3
	var content_t := 1
	var sb := _style_from_texture(tex, 2, content_l, content_t)
	_blank_styles[key] = sb
	return sb


static func grenade_button_style(pressed: bool, hover: bool, disabled: bool = false) -> StyleBoxTexture:
	## grenade_button.png uses the same bevel as blank_button.png. Keep that
	## frame, and draw the grenade as an icon so it is not stretched with it.
	return blank_button_style(pressed, hover, disabled)


## The grenade is a separate capped icon, so toolbar growth does not resize it.
static func apply_grenade_layout_scale(_scale_x: float, _scale_y: float) -> void:
	pass


static func _style_key(pressed: bool, hover: bool, disabled: bool) -> String:
	return "%d%d%d" % [int(pressed), int(hover), int(disabled)]


static func _ensure_textures() -> void:
	if _textures_ready:
		return
	_blank_tex_normal = _load_texture(BLANK_BUTTON_PATH, true)
	_blank_tex_pressed = _make_pressed_texture(_blank_tex_normal)
	_blank_tex_disabled = _make_modulated_texture(_blank_tex_normal, Color(0.85, 0.85, 0.85, 1.0))
	_grenade_icon = _load_grenade_icon()
	_textures_ready = true


static func _load_grenade_icon() -> Texture2D:
	# Always read the imported original. Raw source PNGs aren't guaranteed to be
	# present in an export, and the old separate PNG was replacement artwork.
	var source := ORIGINAL_GRENADE_BUTTON.get_image()
	var backing := _blank_tex_normal.get_image()
	var icon := Image.create(GRENADE_ART_RECT.size.x, GRENADE_ART_RECT.size.y, false, Image.FORMAT_RGBA8)
	for y in range(icon.get_height()):
		for x in range(icon.get_width()):
			var source_point := GRENADE_ART_RECT.position + Vector2i(x, y)
			var pixel := source.get_pixelv(source_point)
			var background := backing.get_pixelv(source_point)
			# Lift the dark artwork off the blank bevel so it doesn't bring a
			# rectangular patch with it on pressed and disabled button states.
			var alpha := maxf((background.r - pixel.r) / maxf(background.r, 0.001),
				maxf((background.g - pixel.g) / maxf(background.g, 0.001),
					(background.b - pixel.b) / maxf(background.b, 0.001)))
			if alpha < 0.075:
				continue
			var ink := (pixel - background * (1.0 - alpha)) / alpha
			icon.set_pixel(x, y, Color(clampf(ink.r, 0, 1), clampf(ink.g, 0, 1), clampf(ink.b, 0, 1), alpha))
	return ImageTexture.create_from_image(icon)


static func _load_texture(path: String, procedural_fallback: bool) -> Texture2D:
	if ResourceLoader.exists(path):
		var tex := load(path) as Texture2D
		if tex != null:
			return tex
	if FileAccess.file_exists(path):
		var img := Image.new()
		if img.load(path) == OK:
			return ImageTexture.create_from_image(img)
	if not procedural_fallback:
		return ImageTexture.create_from_image(Image.create(1, 1, false, Image.FORMAT_RGBA8))
	var fallback := Image.create(60, 26, false, Image.FORMAT_RGBA8)
	fallback.fill(BUTTON_FACE)
	_paint_bevel(fallback, true)
	return ImageTexture.create_from_image(fallback)


static func _image_from_texture(tex: Texture2D) -> Image:
	if tex == null:
		return Image.create(60, 26, false, Image.FORMAT_RGBA8)
	var img := tex.get_image()
	if img != null:
		## Decompress / convert so CPU pixel edits work on imported textures.
		if img.is_compressed():
			img.decompress()
		return img
	## Last resort: blank face matching typical button size.
	var fallback := Image.create(60, 26, false, Image.FORMAT_RGBA8)
	fallback.fill(BUTTON_FACE)
	_paint_bevel(fallback, true)
	return fallback


static func _make_pressed_texture(src: Texture2D) -> Texture2D:
	var img := _image_from_texture(src)
	## OG Hold Fire / Fire at Will: pressed is clearly darker + sunken bevel.
	img.adjust_bcs(0.70, 1.0, 1.0)
	var w := img.get_width()
	var h := img.get_height()
	for x in w:
		img.set_pixel(x, 0, img.get_pixel(x, 0).darkened(0.55))
		if h > 2:
			img.set_pixel(x, 1, img.get_pixel(x, 1).darkened(0.28))
		img.set_pixel(x, h - 1, img.get_pixel(x, h - 1).lightened(0.40))
		if h > 3:
			img.set_pixel(x, h - 2, img.get_pixel(x, h - 2).lightened(0.18))
	for y in h:
		img.set_pixel(0, y, img.get_pixel(0, y).darkened(0.55))
		if w > 2:
			img.set_pixel(1, y, img.get_pixel(1, y).darkened(0.28))
		img.set_pixel(w - 1, y, img.get_pixel(w - 1, y).lightened(0.40))
		if w > 3:
			img.set_pixel(w - 2, y, img.get_pixel(w - 2, y).lightened(0.18))
	return ImageTexture.create_from_image(img)


static func _make_modulated_texture(src: Texture2D, _mul: Color) -> Texture2D:
	var img := _image_from_texture(src)
	## Once at startup — dim for disabled without per-frame work.
	img.adjust_bcs(0.85, 1.0, 1.0)
	return ImageTexture.create_from_image(img)


static func _style_from_texture(
	tex: Texture2D,
	margin: int,
	content_h: int,
	content_v: int,
) -> StyleBoxTexture:
	var sb := StyleBoxTexture.new()
	sb.texture = tex
	sb.texture_margin_left = margin
	sb.texture_margin_top = margin
	sb.texture_margin_right = margin
	sb.texture_margin_bottom = margin
	sb.content_margin_left = content_h
	sb.content_margin_top = content_v
	sb.content_margin_right = content_h
	sb.content_margin_bottom = content_v
	## STRETCH is far cheaper than TILE_FIT for dozens of toolbar buttons.
	sb.axis_stretch_horizontal = StyleBoxTexture.AXIS_STRETCH_MODE_STRETCH
	sb.axis_stretch_vertical = StyleBoxTexture.AXIS_STRETCH_MODE_STRETCH
	return sb


static func _paint_bevel(img: Image, raised: bool) -> void:
	var w := img.get_width()
	var h := img.get_height()
	var hi := BEVEL_LIGHT if raised else BEVEL_DARK
	var lo := BEVEL_DARK if raised else BEVEL_LIGHT
	for x in w:
		img.set_pixel(x, 0, hi)
		img.set_pixel(x, h - 1, lo)
	for y in h:
		img.set_pixel(0, y, hi)
		img.set_pixel(w - 1, y, lo)
	img.set_pixel(0, 0, hi)
	img.set_pixel(w - 1, h - 1, lo)
	img.set_pixel(w - 1, 0, lo if raised else hi)
	img.set_pixel(0, h - 1, lo if raised else hi)
