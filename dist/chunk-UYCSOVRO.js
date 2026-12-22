// src/backend.ts
var CAPABILITIES = ["capture", "cheap_hash", "front_sig", "input_mouse", "input_keys", "type_unicode", "paste", "scroll", "drag", "windows_list", "window_focus", "state_snapshot", "element_scan", "element_press", "element_set_value", "menu_by_name", "region_capture", "system_dialog_detect", "dpi_aware", "window_stack"];
var CAPABILITY_TABLE = {
  x11: { capture: "yes", cheap_hash: "yes", front_sig: "yes", input_mouse: "yes", input_keys: "yes", type_unicode: "yes", paste: "no", scroll: "yes", drag: "yes", windows_list: "yes", window_focus: "yes", state_snapshot: "yes", element_scan: "no", element_press: "no", element_set_value: "no", menu_by_name: "no", region_capture: "yes", system_dialog_detect: "no", dpi_aware: "no", window_stack: "yes" },
  macos: { capture: "yes", cheap_hash: "untested", front_sig: "no", input_mouse: "yes", input_keys: "yes", type_unicode: "yes", paste: "yes", scroll: "yes", drag: "yes", windows_list: "yes", window_focus: "yes", state_snapshot: "yes", element_scan: "yes", element_press: "yes", element_set_value: "yes", menu_by_name: "yes", region_capture: "yes", system_dialog_detect: "yes", dpi_aware: "yes", window_stack: "untested" },
  // Windows: 'yes' = a field-kit check of it passed, tested on hosted Windows Server 2022 / 2025 runners (elevated console session), test/field-windows.mjs. NOT covered there: a normal
  // (non-elevated) user session, Windows 10 / 11, more than one monitor. Still 'untested': the blocked paths (an elevated front window / UIPI, the UAC / secure desktop, a locked session:
  // system_dialog_detect), what no check exercises (front_sig, scroll, drag, window_stack), and window_focus: it hid the focused window on Server 2022, and the fix is not yet confirmed by a
  // field run. A row changes only from a field run.
  windows: { capture: "yes", cheap_hash: "yes", front_sig: "untested", input_mouse: "yes", input_keys: "yes", type_unicode: "yes", paste: "yes", scroll: "untested", drag: "untested", windows_list: "yes", window_focus: "untested", state_snapshot: "yes", element_scan: "yes", element_press: "yes", element_set_value: "yes", menu_by_name: "no", region_capture: "yes", system_dialog_detect: "untested", dpi_aware: "yes", window_stack: "untested" }
};

export {
  CAPABILITIES,
  CAPABILITY_TABLE
};
//# sourceMappingURL=chunk-UYCSOVRO.js.map
