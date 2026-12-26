// The desktop's preferences under their names in AppConfig.cpp, kept in this browser as vs.pref.<key>.
import { prefs } from '../store.js';
import { emit } from './bus.js';

/** Every key with its value on a new installation. */
export const DEFAULTS = {
  // General
  language: '', use_inches: '0', default_page: '0', dark_color_mode: '0', single_instance: true, show_splash_screen: true, show_shared_profiles_notification: true, show_daily_tips: true, download_path: '',
  project_load_behaviour: 'ask_when_relevant', max_recent_count: '18', recent_models: false, no_warn_when_modified_gcodes: false, enable_step_mesh_setting: false, linear_defletion: '0.003', angle_defletion: '0.5', is_split_compound: false,
  backup_switch: true, backup_interval: '10', remember_printer_config: true, group_filament_presets: '1', filaments_area_preferred_count: '10', enable_multi_machine: true,
  bambu_smart_print_enabled: false, ai_coach_enabled: true, bambu_connect_auto_update: true, drc_bits: '0',
  // Control
  auto_calculate_flush: 'all', auto_arrange: true, auto_slice_after_change: false, auto_slice_change_delay_seconds: '1', enable_high_low_temp_mixed_printing: false,
  camera_navigation_style: '0', camera_orbit_mult: '1.0', zoom_to_mouse: false, use_free_camera: false, swap_mouse_buttons: false, reverse_mouse_wheel_zoom: false,
  // Graphics
  opengl_antialiasing_samples: '4', opengl_fxaa_enabled: false, opengl_fps_cap: '0', opengl_show_fps_overlay: false, toolkit_size: '100',
  // Online, Developer
  region: 'Asia-Pacific', cloud_providers: 'orca;bbl', stealth_mode: false, check_stable_update_only: false, sync_user_preset: false, sync_system_preset: true, sync_ams_filament_mode: '0', installed_networking: true,
  developer_mode: false, skip_ams_blacklist_check: false, allow_abnormal_storage: false, log_severity_level: 'info',
  // Menus and the canvas
  use_perspective_camera: true, auto_perspective: false, show_gcode_window: false, show_3d_navigator: true, show_plate_gridlines: true, show_axes: true, show_labels: false, show_overhang: false, show_outline: false, show_canvas_zoom_button: true,
  seq_top_layer_only: true, print_button_mode: '',
  // The section "arrange" and what the window remembers
  'arrange.min_object_distance_fff': '0', 'arrange.enable_rotation_fff': false, 'arrange.min_object_distance_fff_seq_print': '0', 'arrange.enable_rotation_fff_seq_print': false, 'arrange.allow_multi_materials_on_same_plate': true, 'arrange.avoid_extrusion_cali_region': true, 'arrange.align_to_y_axis': false,
  'layout.sidebar_width': 390, 'layout.sidebar_collapsed': false, 'layout.sidebar_side': 'left', 'layout.sidebar_x': 60, 'layout.sidebar_y': 40, 'layout.sidebar_height': 760,
  // "Remember my choice"
  do_not_show_modifer_tips: false, do_not_show_object_process_tips: false,
  save_project_choise: '', save_preset_choise: '', sync_after_load_file_show_flag: '',
};

export function pref(key) {
  if (!(key in DEFAULTS)) throw new Error(`Unknown preference: ${key}`);
  return prefs.get(`pref.${key}`, DEFAULTS[key]);
}
export function setPref(key, value) {
  if (value === pref(key)) return;
  prefs.set(`pref.${key}`, value);
  emit('prefs', { key, value });
}
/** Back to a new installation; without keys: everything. */
export const resetPrefs = (keys = Object.keys(DEFAULTS)) => { for (const k of keys) setPref(k, DEFAULTS[k]); };
